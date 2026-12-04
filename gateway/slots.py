"""Config-driven slot extraction backed by per-domain validated slots.yaml."""

from __future__ import annotations

import json
import re
from collections.abc import Collection
from decimal import Decimal
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .text import tokens

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SLOTS_PATH = ROOT / "domains" / "saas" / "slots.yaml"

_NUM_UNIT_RE = re.compile(r"(?:(\$)\s*)?(?<![a-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*-\s*|\s*)([a-z]+)?\b")
_FROM_PREFIX_RE = re.compile(r"\bfrom\s+$")
_TO_PREFIX_RE = re.compile(r"\bto\s+$")

Slots = tuple[
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
    frozenset[tuple[str, str]],
    frozenset[str],
    frozenset[str],
]


def _compile_terms_regex(terms: list[str]) -> re.Pattern[str] | None:
    cleaned = sorted({t.strip().lower() for t in terms if t.strip()}, key=len, reverse=True)
    if not cleaned:
        return None
    alt = "|".join(re.escape(t) for t in cleaned)
    return re.compile(rf"(?<![a-z0-9])(?:{alt})(?![a-z0-9])")


def _format_decimal(d: Decimal) -> str:
    norm = d.normalize()
    txt = format(norm, "f")
    if "." in txt:
        txt = txt.rstrip("0").rstrip(".")
    return "0" if txt in ("-0", "") else txt


class EntityValueSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    aliases: list[str] = Field(default_factory=list)
    exclude_patterns: list[str] = Field(default_factory=list)

    @field_validator("exclude_patterns")
    @classmethod
    def _validate_regexes(cls, patterns: list[str]) -> list[str]:
        for pat in patterns:
            try:
                re.compile(pat, re.IGNORECASE)
            except re.error as exc:
                raise ValueError(f"Invalid exclude_pattern {pat!r}: {exc}") from exc
        return patterns


class EntityGroupSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    values: dict[str, list[str] | EntityValueSpec] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _normalize_values(self) -> EntityGroupSpec:
        if not self.values:
            raise ValueError("Entity group 'values' must not be empty")
        return self


class OrderedPairsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entity_types: list[str] = Field(default_factory=list)


class UnitAliasSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    unit: str = ""
    factor: float = Field(default=1.0, gt=0.0)


class UnitsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    convention: str = Field(min_length=1)
    currency_symbol: str = "usd"
    aliases: dict[str, UnitAliasSpec] = Field(default_factory=dict)


class NegationsSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    words: list[str] = Field(default_factory=list)


class SlotConfig(BaseModel):
    """Startup-validated per-domain slot guard schema loaded from slots.yaml."""

    model_config = ConfigDict(extra="forbid")
    domain: str = Field(min_length=1)
    version: int = Field(default=1, ge=1)
    description: str = ""
    filler_words: list[str] = Field(default_factory=list)
    entities: dict[str, EntityGroupSpec]
    ordered_pairs: OrderedPairsSpec = Field(default_factory=OrderedPairsSpec)
    intents: dict[str, list[str]]
    negations: NegationsSpec
    units: UnitsSpec

    @model_validator(mode="after")
    def _check_ordered_pair_refs(self) -> SlotConfig:
        for etype in self.ordered_pairs.entity_types:
            if etype not in self.entities:
                raise ValueError(f"ordered_pairs references unknown entity_type {etype!r}")
        return self


def load_slot_config(path: str | Path | None = None) -> SlotConfig:
    """Read and validate a slots.yaml file against SlotConfig at startup."""
    target = Path(path) if path is not None else DEFAULT_SLOTS_PATH
    if not target.exists():
        raise ValueError(f"Slots config file not found: {target}")
    try:
        raw = yaml.safe_load(target.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise ValueError(f"Malformed YAML in {target}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValueError(f"Slots config must be a YAML mapping: {target}")
    return SlotConfig.model_validate(raw)


def resolve_slots_path(domain_or_path: str | Path | None = None) -> Path:
    """Resolve an explicit path, domain name (domains/<name>/slots.yaml), or default."""
    if domain_or_path is None:
        return DEFAULT_SLOTS_PATH
    p = Path(domain_or_path)
    if p.suffix in (".yaml", ".yml") or p.exists():
        return p
    return ROOT / "domains" / str(domain_or_path) / "slots.yaml"


class _CompiledEntityValue:
    __slots__ = ("etype", "canonical", "alias_re", "exclude_res")

    def __init__(self, etype: str, canonical: str, spec: EntityValueSpec) -> None:
        self.etype = etype
        self.canonical = canonical
        terms = spec.aliases or [canonical]
        self.alias_re = _compile_terms_regex(terms)
        self.exclude_res = [re.compile(p, re.IGNORECASE) for p in spec.exclude_patterns]


class SlotExtractor:
    """Compiled rule-based slot extractor parameterized entirely by a validated SlotConfig."""

    def __init__(self, config: SlotConfig) -> None:
        self.config = config
        self.domain = config.domain
        self.filler_words: frozenset[str] = frozenset(w.strip().lower() for w in config.filler_words if w.strip())

        self._entity_rules: list[_CompiledEntityValue] = []
        for etype, group in config.entities.items():
            for canonical, raw_spec in group.values.items():
                spec = (
                    EntityValueSpec(aliases=list(raw_spec) or [canonical]) if isinstance(raw_spec, list) else raw_spec
                )
                self._entity_rules.append(_CompiledEntityValue(etype, canonical, spec))

        self._pair_types: frozenset[str] = frozenset(config.ordered_pairs.entity_types)

        self._intent_rules: list[tuple[str, re.Pattern[str]]] = []
        for canonical, terms in config.intents.items():
            pat = _compile_terms_regex(terms or [canonical])
            if pat is not None:
                self._intent_rules.append((canonical, pat))

        self._neg_re = _compile_terms_regex(config.negations.words)
        self._unit_aliases: dict[str, tuple[str, Decimal]] = {
            k.strip().lower(): (v.unit, Decimal(str(v.factor))) for k, v in config.units.aliases.items()
        }
        self._currency_unit = config.units.currency_symbol

    @classmethod
    def from_yaml(cls, path: str | Path | None = None) -> SlotExtractor:
        return cls(load_slot_config(path))

    def extract(self, text: str, vocab: Collection[str] | None = None) -> Slots:
        low = text.lower()

        entities: set[str] = set()
        # Collect candidate non-excluded spans per entity_type, then resolve overlaps longest-first
        # across values of the same entity_type (e.g. "extra large" suppresses nested "large").
        group_candidates: dict[str, list[tuple[int, int, str]]] = {}

        for rule in self._entity_rules:
            if rule.alias_re is None:
                continue
            masked = low
            for ex_re in rule.exclude_res:
                masked = ex_re.sub(lambda m: " " * len(m.group(0)), masked)
            for m in rule.alias_re.finditer(masked):
                tag = f"{rule.etype}:{rule.canonical}"
                group_candidates.setdefault(rule.etype, []).append((m.start(), m.end(), tag))

        pairs: set[tuple[str, str]] = set()
        for etype, raw_spans in group_candidates.items():
            raw_spans.sort(key=lambda sp: (sp[0], -(sp[1] - sp[0])))
            deduped: list[tuple[int, int, str]] = []
            for st, en, tag in raw_spans:
                if deduped and st < deduped[-1][1]:
                    continue
                deduped.append((st, en, tag))
                entities.add(tag)

            if etype not in self._pair_types:
                continue
            for idx, (st, en, tag) in enumerate(deduped):
                prefix = low[:st]
                if _FROM_PREFIX_RE.search(prefix):
                    pairs.add(("from", tag))
                if _TO_PREFIX_RE.search(prefix):
                    pairs.add(("to", tag))
                    if idx > 0:
                        prev_st, prev_en, prev_tag = deduped[idx - 1]
                        between = low[prev_en:st]
                        if re.fullmatch(r"\s+to\s+", between):
                            pairs.add(("from", prev_tag))

        numbers: set[tuple[str, str]] = set()
        for cur, num, raw_unit in _NUM_UNIT_RE.findall(low):
            clean_num = num.replace(",", "")
            if cur:
                numbers.add((_format_decimal(Decimal(clean_num)), self._currency_unit))
            else:
                unit_info = self._unit_aliases.get(raw_unit)
                if unit_info is None:
                    numbers.add((_format_decimal(Decimal(clean_num)), ""))
                else:
                    canon_unit, factor = unit_info
                    scaled = _format_decimal(Decimal(clean_num) * factor)
                    numbers.add((scaled, canon_unit))

        intents = {canon for canon, pat in self._intent_rules if pat.search(low)}

        negations: set[str] = set()
        if self._neg_re is not None:
            for m in self._neg_re.finditer(low):
                negations.add(m.group(0))

        oov: frozenset[str] = frozenset()
        if vocab is not None:
            oov = frozenset(
                t
                for t in tokens(text)
                if t not in vocab and t not in self.filler_words and not t.isdigit() and len(t) > 1
            )

        return (
            frozenset(entities),
            frozenset(numbers),
            frozenset(intents),
            frozenset(pairs),
            oov,
            frozenset(negations),
        )


def slots_to_json(s: Slots) -> str:
    neg = sorted(s[5]) if len(s) > 5 else []
    return json.dumps(
        [
            sorted(s[0]),
            [list(x) for x in sorted(s[1])],
            sorted(s[2]),
            [list(x) for x in sorted(s[3])],
            sorted(s[4]),
            neg,
        ]
    )


def slots_from_json(raw: str) -> Slots:
    arr = json.loads(raw)
    neg = frozenset(arr[5]) if len(arr) > 5 else frozenset()
    return (
        frozenset(arr[0]),
        frozenset((x[0], x[1]) for x in arr[1]),
        frozenset(arr[2]),
        frozenset((x[0], x[1]) for x in arr[3]),
        frozenset(arr[4]),
        neg,
    )
