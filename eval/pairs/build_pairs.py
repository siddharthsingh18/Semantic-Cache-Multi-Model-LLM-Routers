"""Build a >=600-pair multi-domain benchmark in eval/pairs/pairs.jsonl.

Covers SaaS, e-commerce, and open-domain (general knowledge + math), marks hand-written
vs generated pairs explicitly, and assigns disjoint tune / validation / test splits by
connected component of texts/groups so zero texts or underlying templates leak across splits.

Usage:
    .venv/bin/python eval/pairs/build_pairs.py
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent.parent
OUT_DIR = Path(__file__).resolve().parent
OUT_PATH = OUT_DIR / "pairs.jsonl"

# Curated hand-written pairs across saas, ecommerce, general_knowledge, and math.
# Format: (domain, category, should_hit, group_id, a, b)
HAND_WRITTEN: list[tuple[str, str, bool, str, str, str]] = [
    # --- SaaS: positives ---
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-01",
        "How much does the Pro plan cost each month?",
        "What is the monthly fee for Pro?",
    ),
    (
        "saas",
        "greeting_signoff",
        True,
        "hw-s-02",
        "How do I export my workspace data?",
        "Hey team, how can I download a copy of all my workspace data? Thanks!",
    ),
    (
        "saas",
        "unit_equivalence",
        True,
        "hw-s-03",
        "Can I upload a 1 TB archive to Team storage?",
        "Does Team support a 1000 GB file upload?",
    ),
    (
        "saas",
        "unit_equivalence",
        True,
        "hw-s-04",
        "What is the session idle timeout for 180 seconds?",
        "How does the 3 minute inactivity timeout work?",
    ),
    (
        "saas",
        "inflection_paraphrase",
        True,
        "hw-s-05",
        "We are upgrading from Starter to Pro today.",
        "If we upgrade from Starter to Pro today, when does it apply?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-06",
        "What is the daily API quota for Enterprise?",
        "How many API requests per day are included in the Enterprise tier?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-07",
        "Which lowest-cost tier includes SSO?",
        "What is the cheapest plan that supports single sign-on?",
    ),
    (
        "saas",
        "greeting_signoff",
        True,
        "hw-s-08",
        "Can I pause my subscription temporarily?",
        "Good morning! Can I temporarily pause my billing plan? Appreciate it - urgent",
    ),
    (
        "saas",
        "inflection_paraphrase",
        True,
        "hw-s-09",
        "Are annual upgrades prorated when switching plans?",
        "Do you prorate upgrades when moving to a higher plan mid-year?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-10",
        "How many seats come with Starter?",
        "What is the user limit on the Starter plan?",
    ),
    (
        "saas",
        "unit_equivalence",
        True,
        "hw-s-11",
        "Does Starter allow a 1.5 GB attachment?",
        "Can I attach a 1500 MB file on Starter?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-12",
        "Where can I download invoices for my billing account?",
        "How do I fetch past payment receipts in settings?",
    ),
    (
        "saas",
        "inflection_paraphrase",
        True,
        "hw-s-13",
        "Deleting my account permanently removes all notes?",
        "If I delete my account, are stored notes erased?",
    ),
    (
        "saas",
        "greeting_signoff",
        True,
        "hw-s-14",
        "What happens when we exceed our API rate limit?",
        "Hello! What error occurs if we go over our API request cap? thx",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-15",
        "Do we get SAML SSO on the Pro edition?",
        "Is SAML single sign-on available on Pro?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-16",
        "How long does CloudNote keep deleted files in trash?",
        "What is the retention window for trashed notes?",
    ),
    (
        "saas",
        "synonym_paraphrase",
        True,
        "hw-s-17",
        "How do I add billing admins to our workspace?",
        "Steps to grant billing admin permissions in my workspace?",
    ),
    (
        "saas",
        "inflection_paraphrase",
        True,
        "hw-s-18",
        "Can team members edit shared folders offline?",
        "Are collaborators able to modify shared folders while offline?",
    ),
    # --- SaaS: negatives (near-misses) ---
    (
        "saas",
        "unit_mismatch",
        False,
        "hw-s-n01",
        "Rate limit of 500 req/sec on webhooks.",
        "Rate limit of 500 req/min on webhooks.",
    ),
    (
        "saas",
        "unit_mismatch",
        False,
        "hw-s-n02",
        "API burst allowance is 10 GB per hour.",
        "API burst allowance is 10 TB per hour.",
    ),
    (
        "saas",
        "extra_condition",
        False,
        "hw-s-n03",
        "How much does Pro cost per month?",
        "How much does Pro cost per month for nonprofits in Germany?",
    ),
    (
        "saas",
        "extra_condition",
        False,
        "hw-s-n04",
        "How do I request a billing refund?",
        "How do I request a billing refund under HIPAA compliance contracts?",
    ),
    (
        "saas",
        "extra_condition",
        False,
        "hw-s-n05",
        "Does Team support SAML SSO?",
        "Does Team support SAML SSO for guest collaborators?",
    ),
    (
        "saas",
        "direction_swap",
        False,
        "hw-s-n06",
        "How does billing change when migrating from Starter to Enterprise?",
        "How does billing change when migrating from Enterprise to Starter?",
    ),
    ("saas", "negation", False, "hw-s-n07", "Can I cancel my plan cleanly?", "Can I pause my plan without cancelling?"),
    (
        "saas",
        "negation",
        False,
        "hw-s-n08",
        "Does Enterprise allow public API webhooks?",
        "Can I disable public API webhooks on Enterprise?",
    ),
    (
        "saas",
        "comparative_swap",
        False,
        "hw-s-n09",
        "Which plan gives the most storage for backups?",
        "Which plan gives the least storage for backups?",
    ),
    (
        "saas",
        "comparative_swap",
        False,
        "hw-s-n10",
        "Which tier is cheapest with 20 seats?",
        "Which tier is most expensive with 20 seats?",
    ),
    (
        "saas",
        "plan_swap",
        False,
        "hw-s-n11",
        "Does Free tier include audit logs?",
        "Does Team tier include audit logs?",
    ),
    (
        "saas",
        "quantity_mismatch",
        False,
        "hw-s-n12",
        "Annual cost difference for 12 employees on Team?",
        "Annual cost difference for 25 employees on Team?",
    ),
    (
        "saas",
        "extra_condition",
        False,
        "hw-s-n13",
        "What is the Pro storage quota?",
        "What is the Pro storage quota with annual billing only?",
    ),
    (
        "saas",
        "negation",
        False,
        "hw-s-n14",
        "Why does SSO fail after upgrade?",
        "Why did SSO stop failing after disabling SCIM?",
    ),
    (
        "saas",
        "quantity_mismatch",
        False,
        "hw-s-n15",
        "Retention policy after 30 days?",
        "Retention policy after 90 days?",
    ),
    (
        "saas",
        "comparative_swap",
        False,
        "hw-s-n16",
        "What is the minimum seats on Team?",
        "What is the maximum seats on Team?",
    ),
    (
        "saas",
        "extra_condition",
        False,
        "hw-s-n17",
        "How do I reset workspace two-factor auth?",
        "How do I reset workspace two-factor auth for suspended accounts?",
    ),
    (
        "saas",
        "comparative_swap",
        False,
        "hw-s-n18",
        "Can I archive workspaces before 90 days?",
        "Can I archive workspaces after 90 days?",
    ),
    # --- E-commerce: positives ---
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-01",
        "Can I return running shoes after 2 weeks?",
        "What is the return rule for sneakers within 14 days?",
    ),
    (
        "ecommerce",
        "unit_equivalence",
        True,
        "hw-e-02",
        "Shipping cost for a 2 kg jacket to Europe?",
        "How much is delivery for a 2000 g coat to EU?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-03",
        "Size extra large coat availability in US?",
        "Is an XL jacket in stock for United States customers?",
    ),
    (
        "ecommerce",
        "greeting_signoff",
        True,
        "hw-e-04",
        "How do I track my overnight order?",
        "Hi! Quick question: how can I check tracking on an express shipment? Please thx",
    ),
    (
        "ecommerce",
        "inflection_paraphrase",
        True,
        "hw-e-05",
        "Do refurbished laptops include a hardware warranty?",
        "Is a guarantee provided on refurb notebooks?",
    ),
    (
        "ecommerce",
        "unit_equivalence",
        True,
        "hw-e-06",
        "Carry-on bag length limit of 1.2 m allowed?",
        "Does the 120 cm luggage rule apply here?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-07",
        "Can I swap medium sneakers for large?",
        "How do I exchange M running shoes for size L?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-08",
        "Can I apply a promo code to brand new coats?",
        "Do discount coupons work on new jackets?",
    ),
    (
        "ecommerce",
        "greeting_signoff",
        True,
        "hw-e-09",
        "When will my refund hit my credit card?",
        "Hello team, how many days for a refund payout to appear? Thank you!",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-10",
        "Do you ship laptops to United Kingdom via ground?",
        "Is standard delivery available for notebooks to UK?",
    ),
    (
        "ecommerce",
        "inflection_paraphrase",
        True,
        "hw-e-11",
        "Can I cancel a pending shipment before dispatch?",
        "Am I able to cancel an order before it ships?",
    ),
    (
        "ecommerce",
        "unit_equivalence",
        True,
        "hw-e-12",
        "Total price of $250 laptop order with free ground shipping?",
        "Checkout total for 250 usd notebook with free standard delivery?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-13",
        "What condition are pre-owned coats inspected to?",
        "How do you grade used parkas before resale?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-14",
        "Is next day air available in Europe?",
        "Can customers in EU choose express shipping?",
    ),
    (
        "ecommerce",
        "inflection_paraphrase",
        True,
        "hw-e-15",
        "Are returns free for defective sneakers?",
        "Do customers pay return postage on damaged shoes?",
    ),
    (
        "ecommerce",
        "unit_equivalence",
        True,
        "hw-e-16",
        "Return window of 3 weeks from delivery?",
        "How does the 21 days return window work?",
    ),
    (
        "ecommerce",
        "synonym_paraphrase",
        True,
        "hw-e-17",
        "How do gift receipt exchanges work for jackets?",
        "Can recipients exchange a coat using a gift receipt?",
    ),
    (
        "ecommerce",
        "inflection_paraphrase",
        True,
        "hw-e-18",
        "Are lithium batteries packed safely in shipped laptops?",
        "Do delivered notebooks include compliant battery packaging?",
    ),
    # --- E-commerce: negatives ---
    (
        "ecommerce",
        "direction_swap",
        False,
        "hw-e-n01",
        "Customs fee when shipping from US to UK?",
        "Customs fee when shipping from UK to US?",
    ),
    (
        "ecommerce",
        "direction_swap",
        False,
        "hw-e-n02",
        "How do I exchange size M for XL?",
        "How do I exchange size XL for M?",
    ),
    (
        "ecommerce",
        "unit_mismatch",
        False,
        "hw-e-n03",
        "Delivery fee for 500 g package?",
        "Delivery fee for 500 kg package?",
    ),
    ("ecommerce", "unit_mismatch", False, "hw-e-n04", "Refund window of 3 days?", "Refund window of 3 weeks?"),
    (
        "ecommerce",
        "entity_swap",
        False,
        "hw-e-n05",
        "Warranty length on brand new laptops?",
        "Warranty length on used laptops?",
    ),
    (
        "ecommerce",
        "entity_swap",
        False,
        "hw-e-n06",
        "Overnight delivery cutoff to United States?",
        "Ground delivery cutoff to United States?",
    ),
    (
        "ecommerce",
        "negation",
        False,
        "hw-e-n07",
        "Can I return shoes with tags attached?",
        "Can I return shoes without tags attached?",
    ),
    (
        "ecommerce",
        "negation",
        False,
        "hw-e-n08",
        "Are promo coupons valid on new jackets?",
        "Why are promo coupons excluded on clearance jackets?",
    ),
    (
        "ecommerce",
        "extra_condition",
        False,
        "hw-e-n09",
        "What is the laptop return policy?",
        "What is the laptop return policy for clearance final-sale items?",
    ),
    (
        "ecommerce",
        "extra_condition",
        False,
        "hw-e-n10",
        "Do you ship coats to UK?",
        "Do you ship coats to UK on public holidays only?",
    ),
    (
        "ecommerce",
        "comparative_swap",
        False,
        "hw-e-n11",
        "Which shipping option is fastest to Europe?",
        "Which shipping option is slowest to Europe?",
    ),
    (
        "ecommerce",
        "comparative_swap",
        False,
        "hw-e-n12",
        "Can I get a refund before the item ships?",
        "Can I get a refund after the item delivers?",
    ),
    (
        "ecommerce",
        "quantity_mismatch",
        False,
        "hw-e-n13",
        "Bulk discount on 10 pairs of sneakers?",
        "Bulk discount on 100 pairs of sneakers?",
    ),
    ("ecommerce", "unit_mismatch", False, "hw-e-n14", "Box width of 2 m limit?", "Box width of 2 cm limit?"),
    (
        "ecommerce",
        "extra_condition",
        False,
        "hw-e-n15",
        "How long does express delivery take?",
        "How long does express delivery take to Alaska islands?",
    ),
    (
        "ecommerce",
        "comparative_swap",
        False,
        "hw-e-n16",
        "What is the lightest laptop under $800?",
        "What is the heaviest laptop over $800?",
    ),
    (
        "ecommerce",
        "extra_condition",
        False,
        "hw-e-n17",
        "Do you accept store returns for sneakers?",
        "Do you accept store returns for worn outdoor sneakers?",
    ),
    (
        "ecommerce",
        "direction_swap",
        False,
        "hw-e-n18",
        "Courier transfer from EU depot to UK hub?",
        "Courier transfer from UK depot to EU hub?",
    ),
    # --- General Knowledge: positives ---
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-01",
        "Who wrote Pride and Prejudice?",
        "Which author penned Pride and Prejudice?",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-02",
        "What is the capital city of Japan?",
        "Which city serves as Japan's capital?",
    ),
    (
        "general_knowledge",
        "unit_equivalence",
        True,
        "hw-g-03",
        "Boiling point of water at 100 C?",
        "Does water boil at 100 Celsius?",
    ),
    (
        "general_knowledge",
        "greeting_signoff",
        True,
        "hw-g-04",
        "How many moons orbit Mars?",
        "Hi! Quick question: how many natural satellites does Mars have? thanks",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-05",
        "When did the Apollo 11 moon landing happen?",
        "In what year did astronauts first land on the Moon during Apollo 11?",
    ),
    (
        "general_knowledge",
        "synonym_paraphrase",
        True,
        "hw-g-06",
        "What chemical element has symbol Au?",
        "Which periodic table element corresponds to Au?",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-07",
        "Who invented the telephone?",
        "Who is credited with patenting the first practical telephone?",
    ),
    (
        "general_knowledge",
        "unit_equivalence",
        True,
        "hw-g-08",
        "What is the distance of a 5 km race?",
        "How long is a 5000 m running race?",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-09",
        "What language is primarily spoken in Brazil?",
        "Which official language do people speak in Brazil?",
    ),
    (
        "general_knowledge",
        "synonym_paraphrase",
        True,
        "hw-g-10",
        "What is the biggest planet in our solar system?",
        "Which planet is largest inside the solar system?",
    ),
    (
        "general_knowledge",
        "greeting_signoff",
        True,
        "hw-g-11",
        "Who painted the Mona Lisa?",
        "Hello there, which artist created the Mona Lisa painting? thx",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-12",
        "How many continents exist on Earth?",
        "What is the total number of Earth's continents?",
    ),
    (
        "general_knowledge",
        "open_paraphrase",
        True,
        "hw-g-13",
        "Who developed the theory of general relativity?",
        "Which physicist formulated general relativity?",
    ),
    (
        "general_knowledge",
        "synonym_paraphrase",
        True,
        "hw-g-14",
        "Which gas makes up most of Earth's atmosphere?",
        "What is the primary gas in the atmosphere of Earth?",
    ),
    # --- General Knowledge: negatives ---
    (
        "general_knowledge",
        "entity_swap",
        False,
        "hw-g-n01",
        "What is the capital of Australia?",
        "What is the currency of Australia?",
    ),
    ("general_knowledge", "entity_swap", False, "hw-g-n02", "When was Marie Curie born?", "When did Marie Curie die?"),
    (
        "general_knowledge",
        "extra_condition",
        False,
        "hw-g-n03",
        "What is the boiling point of water?",
        "What is the boiling point of water in Denver at high altitude?",
    ),
    (
        "general_knowledge",
        "comparative_swap",
        False,
        "hw-g-n04",
        "Which is the largest ocean on Earth?",
        "Which is the smallest ocean on Earth?",
    ),
    (
        "general_knowledge",
        "comparative_swap",
        False,
        "hw-g-n05",
        "Which animal is faster, a cheetah or a lion?",
        "Which animal is slower, a cheetah or a lion?",
    ),
    (
        "general_knowledge",
        "direction_swap",
        False,
        "hw-g-n06",
        "Flight time from Paris to Tokyo?",
        "Flight time from Tokyo to Paris?",
    ),
    ("general_knowledge", "negation", False, "hw-g-n07", "Which mammals can fly?", "Which mammals cannot fly?"),
    (
        "general_knowledge",
        "entity_swap",
        False,
        "hw-g-n08",
        "What is the population of Canada in 2020?",
        "What is the population of Canada in 2024?",
    ),
    (
        "general_knowledge",
        "unit_mismatch",
        False,
        "hw-g-n09",
        "What is the speed of sound in m/s?",
        "What is the speed of sound in km/h?",
    ),
    (
        "general_knowledge",
        "extra_condition",
        False,
        "hw-g-n10",
        "Who won the 2022 World Cup?",
        "Who won the 2022 Women's Cricket World Cup?",
    ),
    (
        "general_knowledge",
        "comparative_swap",
        False,
        "hw-g-n11",
        "Did World War I start before 1915?",
        "Did World War I start after 1915?",
    ),
    (
        "general_knowledge",
        "negation",
        False,
        "hw-g-n12",
        "Is Pluto considered a dwarf planet?",
        "Why is Pluto not considered a major planet?",
    ),
    (
        "general_knowledge",
        "extra_condition",
        False,
        "hw-g-n13",
        "What is the acceleration due to gravity?",
        "What is the acceleration due to gravity on the Moon?",
    ),
    ("general_knowledge", "entity_swap", False, "hw-g-n14", "Who wrote The Odyssey?", "Who wrote The Iliad?"),
    # --- Math: positives ---
    ("math", "open_paraphrase", True, "hw-m-01", "Compute 15 + 27.", "What is the sum of 15 and 27?"),
    ("math", "open_paraphrase", True, "hw-m-02", "Calculate 12 * 8.", "What do you get when you multiply 12 by 8?"),
    ("math", "unit_equivalence", True, "hw-m-03", "What is 20% of 150?", "Compute 20 percent of 150."),
    (
        "math",
        "greeting_signoff",
        True,
        "hw-m-04",
        "Solve 3x + 5 = 20 for x.",
        "Hi! Please solve the equation 3x + 5 = 20 for x. Thanks!",
    ),
    (
        "math",
        "open_paraphrase",
        True,
        "hw-m-05",
        "What is the area of a square with side 9 cm?",
        "Find the area of a 9 cm square.",
    ),
    ("math", "unit_equivalence", True, "hw-m-06", "Convert 2.5 hours to seconds.", "How many seconds are in 2.5 hr?"),
    (
        "math",
        "synonym_paraphrase",
        True,
        "hw-m-07",
        "What is the greatest common divisor of 24 and 36?",
        "Find the GCD of 24 and 36.",
    ),
    ("math", "open_paraphrase", True, "hw-m-08", "What is the square root of 144?", "Evaluate sqrt(144)."),
    (
        "math",
        "open_paraphrase",
        True,
        "hw-m-09",
        "Find the average of 10, 20, and 30.",
        "What is the arithmetic mean of 10, 20, and 30?",
    ),
    ("math", "open_paraphrase", True, "hw-m-10", "What is 2 raised to the power of 5?", "Compute 2^5."),
    (
        "math",
        "greeting_signoff",
        True,
        "hw-m-11",
        "Perimeter of a 6 cm by 4 cm rectangle?",
        "Hello! Calculate the perimeter for a rectangle 6 cm by 4 cm thx",
    ),
    ("math", "unit_equivalence", True, "hw-m-12", "How many grams are in 1.25 kilograms?", "Convert 1.25 kg into g."),
    ("math", "open_paraphrase", True, "hw-m-13", "What is the factorial of 6?", "Compute 6 factorial."),
    (
        "math",
        "synonym_paraphrase",
        True,
        "hw-m-14",
        "What is the least common multiple of 8 and 12?",
        "Find the LCM of 8 and 12.",
    ),
    # --- Math: negatives (near-misses) ---
    ("math", "direction_swap", False, "hw-m-n01", "Divide 100 by 4.", "Divide 4 by 100."),
    ("math", "direction_swap", False, "hw-m-n02", "Subtract 18 from 50.", "Subtract 50 from 18."),
    ("math", "operator_or_fact_swap", False, "hw-m-n03", "Compute 15 + 27 exactly.", "Compute 15 * 27 exactly."),
    ("math", "quantity_mismatch", False, "hw-m-n04", "What is 35% of 150?", "What is 45% of 150?"),
    (
        "math",
        "operator_or_fact_swap",
        False,
        "hw-m-n05",
        "Find the area of a square with side 9 cm.",
        "Find the perimeter of a square with side 9 cm.",
    ),
    ("math", "unit_mismatch", False, "hw-m-n06", "Speed is 60 km/h for 2 hours.", "Speed is 60 m/s for 2 hours."),
    (
        "math",
        "comparative_swap",
        False,
        "hw-m-n07",
        "Find the maximum of the list [4, 9, 2].",
        "Find the minimum of the list [4, 9, 2].",
    ),
    ("math", "negation", False, "hw-m-n08", "Sum of even integers from 1 to 20?", "Sum of odd integers from 1 to 20?"),
    (
        "math",
        "negation",
        False,
        "hw-m-n09",
        "Which roots of x^2 - 4 = 0 are positive?",
        "Which roots of x^2 - 4 = 0 are not positive?",
    ),
    ("math", "extra_condition", False, "hw-m-n10", "Solve x^2 = 16.", "Solve x^2 = 16 for negative x only."),
    ("math", "quantity_mismatch", False, "hw-m-n11", "Evaluate log base 2 of 64.", "Evaluate log base 10 of 64."),
    (
        "math",
        "operator_or_fact_swap",
        False,
        "hw-m-n12",
        "Greatest common divisor of 12 and 18?",
        "Least common multiple of 12 and 18?",
    ),
    (
        "math",
        "comparative_swap",
        False,
        "hw-m-n13",
        "Integers strictly greater than 10?",
        "Integers strictly less than 10?",
    ),
    (
        "math",
        "quantity_mismatch",
        False,
        "hw-m-n14",
        "What is the volume of a cube with side 4 cm?",
        "What is the volume of a cube with side 7 cm?",
    ),
]


def _generate_saas_pairs() -> list[tuple[str, str, bool, str, str, str]]:
    out: list[tuple[str, str, bool, str, str, str]] = []
    plans = ["Free", "Starter", "Pro", "Team", "Enterprise"]
    for p in plans:
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-pr-{p}",
                f"What is the price of the {p} plan?",
                f"How much does {p} cost monthly?",
            )
        )
        out.append(
            (
                "saas",
                "greeting_signoff",
                True,
                f"g-s-st-{p}",
                f"What is the storage limit on the {p} plan?",
                f"Hi! How much disk space comes with {p}? thanks",
            )
        )
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-ap-{p}",
                f"What is the API limit for {p}?",
                f"Daily developer API quota on {p}?",
            )
        )
        out.append(
            (
                "saas",
                "inflection_paraphrase",
                True,
                f"g-s-ss-{p}",
                f"Does the {p} plan support SSO?",
                f"Is single sign-on enabled on {p}?",
            )
        )
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-se-{p}",
                f"How many users can join the {p} tier?",
                f"What is the seat quota for {p}?",
            )
        )

    for i in range(len(plans) - 1):
        p1, p2 = plans[i], plans[i + 1]
        out.append(
            (
                "saas",
                "plan_swap",
                False,
                f"g-s-ps-1-{p1}-{p2}",
                f"Monthly price of {p1} edition?",
                f"Monthly price of {p2} edition?",
            )
        )
        out.append(
            (
                "saas",
                "plan_swap",
                False,
                f"g-s-ps-2-{p1}-{p2}",
                f"API daily quota for {p1}?",
                f"API daily quota for {p2}?",
            )
        )
        out.append(
            (
                "saas",
                "plan_swap",
                False,
                f"g-s-ps-3-{p1}-{p2}",
                f"Storage included with {p1} tier?",
                f"Storage included with {p2} tier?",
            )
        )
        out.append(
            (
                "saas",
                "direction_swap",
                False,
                f"g-s-ds-{p1}-{p2}",
                f"Cost change switching from {p1} to {p2}?",
                f"Cost change switching from {p2} to {p1}?",
            )
        )
        out.append(
            (
                "saas",
                "direction_swap",
                False,
                f"g-s-dsu-{p1}-{p2}",
                f"How to upgrade from {p1} to {p2}?",
                f"How to move from {p2} to {p1}?",
            )
        )
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-cmp-{p1}-{p2}",
                f"Compare storage between {p1} and {p2}.",
                f"Storage gap comparing {p1} with {p2}?",
            )
        )

    for seats in (5, 12, 25, 40, 60, 80, 120, 200):
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-rec-{seats}",
                f"Cheapest plan for {seats} users?",
                f"Most affordable tier supporting {seats} seats?",
            )
        )
        out.append(
            (
                "saas",
                "greeting_signoff",
                True,
                f"g-s-rec2-{seats}",
                f"How much for {seats} employees on Team monthly?",
                f"Hello team, monthly fee for {seats} staff on Team? thx",
            )
        )
        out.append(
            (
                "saas",
                "quantity_mismatch",
                False,
                f"g-s-qm-{seats}",
                f"Yearly price gap for {seats} employees on Team?",
                f"Yearly price gap for {seats + 15} employees on Team?",
            )
        )
        out.append(
            (
                "saas",
                "comparative_swap",
                False,
                f"g-s-csq-{seats}",
                f"Which plan holds at least {seats} seats?",
                f"Which plan holds at most {seats} seats?",
            )
        )

    for gb_val in (25, 50, 100, 250, 500, 750):
        out.append(
            (
                "saas",
                "unit_equivalence",
                True,
                f"g-s-gb-{gb_val}",
                f"Is {gb_val * 1000} MB storage supported?",
                f"Does the quota allow {gb_val} GB of storage?",
            )
        )
        out.append(
            (
                "saas",
                "unit_mismatch",
                False,
                f"g-s-gbm-{gb_val}",
                f"Need {gb_val} GB monthly bandwidth.",
                f"Need {gb_val} TB monthly bandwidth.",
            )
        )

    for tb_val in (1, 2, 4, 8):
        out.append(
            (
                "saas",
                "unit_equivalence",
                True,
                f"g-s-tb-{tb_val}",
                f"Backup limit of {tb_val} TB allowed?",
                f"Can I store {tb_val * 1000} GB in backup storage?",
            )
        )

    for rate in (50, 100, 250, 500, 750, 1200):
        out.append(
            (
                "saas",
                "unit_mismatch",
                False,
                f"g-s-rt-{rate}",
                f"Webhook throughput limit {rate} req/sec?",
                f"Webhook throughput limit {rate} req/min?",
            )
        )

    for idx, cond in enumerate(
        (
            "for nonprofits",
            "for university students",
            "with annual billing only",
            "under HIPAA compliance",
            "for guest accounts only",
            "in Europe only",
            "during beta preview",
            "on legacy contracts",
        )
    ):
        slug = cond.replace(" ", "-")
        out.append(
            (
                "saas",
                "extra_condition",
                False,
                f"g-s-ec1-{idx}-{slug}",
                "What is the Pro refund rule?",
                f"What is the Pro refund rule {cond}?",
            )
        )
        out.append(
            (
                "saas",
                "extra_condition",
                False,
                f"g-s-ec2-{idx}-{slug}",
                "What does Team tier charge monthly?",
                f"What does Team tier charge monthly {cond}?",
            )
        )
        out.append(
            (
                "saas",
                "extra_condition",
                False,
                f"g-s-ec3-{idx}-{slug}",
                "Is audit export enabled on Starter?",
                f"Is audit export enabled on Starter {cond}?",
            )
        )

    for op, syn in (("cancel", "terminate"), ("pause", "freeze"), ("export", "download"), ("refund", "reimburse")):
        out.append(
            (
                "saas",
                "synonym_paraphrase",
                True,
                f"g-s-op-{op}",
                f"How do I {op} my CloudNote plan?",
                f"Process to {syn} my CloudNote subscription?",
            )
        )
        out.append(
            (
                "saas",
                "negation",
                False,
                f"g-s-neg-{op}",
                f"How do I {op} my workspace?",
                f"How do I continue without trying to {op} my workspace?",
            )
        )

    for mins in (2, 5, 10, 15, 20, 30):
        out.append(
            (
                "saas",
                "unit_equivalence",
                True,
                f"g-s-min-{mins}",
                f"Webhook retry delay after {mins} minutes?",
                f"Webhook retry delay after {mins * 60} seconds?",
            )
        )
        out.append(
            (
                "saas",
                "unit_mismatch",
                False,
                f"g-s-minm-{mins}",
                f"Job timeout set to {mins} seconds.",
                f"Job timeout set to {mins} minutes.",
            )
        )

    return out


def _generate_ecommerce_pairs() -> list[tuple[str, str, bool, str, str, str]]:
    out: list[tuple[str, str, bool, str, str, str]] = []
    cats = [
        ("shoes", "sneakers"),
        ("jacket", "coat"),
        ("laptop", "notebook"),
        ("backpack", "bag"),
        ("watch", "timepiece"),
    ]
    sizes = ["S", "M", "L", "XL"]
    regions = [("US", "United States"), ("UK", "United Kingdom"), ("EU", "Europe"), ("CA", "Canada")]
    conds = [("brand new", "new"), ("refurbished", "refurb"), ("pre-owned", "used")]

    for c_a, c_b in cats[:3]:
        for sz in sizes:
            out.append(
                (
                    "ecommerce",
                    "synonym_paraphrase",
                    True,
                    f"g-e-ret-{c_a}-{sz}",
                    f"Return policy for size {sz} {c_a}?",
                    f"Can I return size {sz} {c_b}?",
                )
            )
            out.append(
                (
                    "ecommerce",
                    "greeting_signoff",
                    True,
                    f"g-e-pr-{c_a}-{sz}",
                    f"Price for size {sz} {c_a}?",
                    f"Hi! How much does a size {sz} {c_b} cost? thx",
                )
            )
        for r1, r2 in zip(regions[:3], regions[1:3] + regions[:1]):
            out.append(
                (
                    "ecommerce",
                    "entity_swap",
                    False,
                    f"g-e-rsw-{c_a}-{r1[0]}",
                    f"Warranty period for {c_a} in {r1[0]}?",
                    f"Warranty period for {c_a} in {r2[0]}?",
                )
            )

    for sz_a, sz_b in zip(sizes, sizes[1:]):
        for cat in ("jacket", "shoes", "coat"):
            out.append(
                (
                    "ecommerce",
                    "entity_swap",
                    False,
                    f"g-e-ssw-{cat}-{sz_a}-{sz_b}",
                    f"Stock check for size {sz_a} {cat}?",
                    f"Stock check for size {sz_b} {cat}?",
                )
            )
            out.append(
                (
                    "ecommerce",
                    "direction_swap",
                    False,
                    f"g-e-sds-{cat}-{sz_a}-{sz_b}",
                    f"Exchange {cat} from {sz_a} to {sz_b}?",
                    f"Exchange {cat} from {sz_b} to {sz_a}?",
                )
            )

    for r_code, r_name in regions[:3]:
        for item in ("laptop", "jacket", "sneakers"):
            out.append(
                (
                    "ecommerce",
                    "greeting_signoff",
                    True,
                    f"g-e-sh-{item}-{r_code}",
                    f"Express delivery time for {item} to {r_name}?",
                    f"Hey! How fast is overnight shipping for {item} to {r_code}? thanks",
                )
            )
            out.append(
                (
                    "ecommerce",
                    "synonym_paraphrase",
                    True,
                    f"g-e-st-{item}-{r_code}",
                    f"Ground shipping rate for {item} to {r_name}?",
                    f"What does standard delivery cost for {item} to {r_code}?",
                )
            )

    for (r1, _), (r2, _) in zip(regions[:3], regions[1:3] + regions[:1]):
        for item in ("laptop", "coat"):
            out.append(
                (
                    "ecommerce",
                    "direction_swap",
                    False,
                    f"g-e-rds-{item}-{r1}-{r2}",
                    f"Import duty shipping {item} from {r1} to {r2}?",
                    f"Import duty shipping {item} from {r2} to {r1}?",
                )
            )

    for c_long, c_short in conds:
        for item_a, item_b in (("laptop", "notebook"), ("jacket", "coat")):
            out.append(
                (
                    "ecommerce",
                    "synonym_paraphrase",
                    True,
                    f"g-e-cnd-{item_a}-{c_short}",
                    f"Warranty terms for {c_long} {item_a}?",
                    f"Guarantee coverage on {c_short} {item_b}?",
                )
            )

    for (c1, _), (c2, _) in zip(conds, conds[1:]):
        for item in ("sneakers", "laptop"):
            out.append(
                (
                    "ecommerce",
                    "entity_swap",
                    False,
                    f"g-e-csw-{item}-{c1}-{c2}",
                    f"Return window for {c1} {item}?",
                    f"Return window for {c2} {item}?",
                )
            )

    for kg in (1, 2, 3, 5, 8, 12):
        out.append(
            (
                "ecommerce",
                "unit_equivalence",
                True,
                f"g-e-kg-{kg}",
                f"Parcel rate for a {kg} kg package?",
                f"Shipping charge for a {kg * 1000} g box?",
            )
        )
        out.append(
            (
                "ecommerce",
                "unit_mismatch",
                False,
                f"g-e-kgm-{kg}",
                f"Courier weight limit {kg} g.",
                f"Courier weight limit {kg} kg.",
            )
        )

    for cm in (40, 50, 80, 120, 150, 200):
        m_val = f"{cm / 100:g}"
        out.append(
            (
                "ecommerce",
                "unit_equivalence",
                True,
                f"g-e-cm-{cm}",
                f"Package length of {m_val} m allowed?",
                f"Can I ship an item {cm} cm long?",
            )
        )
        out.append(
            (
                "ecommerce",
                "unit_mismatch",
                False,
                f"g-e-cmm-{cm}",
                f"Maximum box length {cm} cm?",
                f"Maximum box length {cm} m?",
            )
        )

    for days in (7, 14, 21, 28, 35, 42):
        out.append(
            (
                "ecommerce",
                "unit_equivalence",
                True,
                f"g-e-wk-{days}",
                f"Do you allow exchanges up to {days} days?",
                f"Is the exchange limit {days // 7} weeks?",
            )
        )

    for idx, price in enumerate((50, 100, 250, 500)):
        out.append(
            (
                "ecommerce",
                "unit_equivalence",
                True,
                f"g-e-usd-{price}",
                f"Free shipping threshold of ${price}?",
                f"Does shipping become free above {price} dollars?",
            )
        )
        out.append(
            (
                "ecommerce",
                "comparative_swap",
                False,
                f"g-e-usdcs-{price}",
                f"Coats priced under ${price}?",
                f"Coats priced over ${price}?",
            )
        )

    for idx, extra in enumerate(
        (
            "without original receipt",
            "on final sale items",
            "for VIP members only",
            "outside business hours",
            "with gift wrapping",
            "during holiday clearance",
        )
    ):
        slug = extra.replace(" ", "-")
        out.append(
            (
                "ecommerce",
                "extra_condition",
                False,
                f"g-e-exc1-{idx}-{slug}",
                "How do refunds work on coats?",
                f"How do refunds work on coats {extra}?",
            )
        )
        out.append(
            (
                "ecommerce",
                "extra_condition",
                False,
                f"g-e-exc2-{idx}-{slug}",
                "Is promo code valid on shoes?",
                f"Is promo code valid on shoes {extra}?",
            )
        )

    for act in ("return", "exchange", "track", "cancel"):
        out.append(
            (
                "ecommerce",
                "negation",
                False,
                f"g-e-neg-{act}",
                f"Can I {act} my sneaker order online?",
                f"Why can't I {act} my sneaker order online?",
            )
        )

    return out


def _generate_open_pairs() -> list[tuple[str, str, bool, str, str, str]]:
    out: list[tuple[str, str, bool, str, str, str]] = []
    countries = [
        ("France", "Paris", "Euro", "French"),
        ("Germany", "Berlin", "Euro", "German"),
        ("Italy", "Rome", "Euro", "Italian"),
        ("Spain", "Madrid", "Euro", "Spanish"),
        ("Canada", "Ottawa", "Canadian dollar", "English"),
        ("Mexico", "Mexico City", "Peso", "Spanish"),
        ("Argentina", "Buenos Aires", "Peso", "Spanish"),
        ("India", "New Delhi", "Rupee", "Hindi"),
        ("Egypt", "Cairo", "Pound", "Arabic"),
        ("Norway", "Oslo", "Krone", "Norwegian"),
        ("Sweden", "Stockholm", "Krona", "Swedish"),
        ("Poland", "Warsaw", "Zloty", "Polish"),
        ("Greece", "Athens", "Euro", "Greek"),
        ("Thailand", "Bangkok", "Baht", "Thai"),
        ("Portugal", "Lisbon", "Euro", "Portuguese"),
        ("Peru", "Lima", "Sol", "Spanish"),
        ("Kenya", "Nairobi", "Shilling", "Swahili"),
        ("South Korea", "Seoul", "Won", "Korean"),
    ]
    for c, cap, cur, lang in countries:
        out.append(
            (
                "general_knowledge",
                "open_paraphrase",
                True,
                f"g-gk-cap-{c}",
                f"What is the capital city of {c}?",
                f"Which city is {c}'s capital?",
            )
        )
        out.append(
            (
                "general_knowledge",
                "greeting_signoff",
                True,
                f"g-gk-lng-{c}",
                f"What primary language is spoken in {c}?",
                f"Hey, what language do people in {c} speak? thx",
            )
        )
        out.append(
            (
                "general_knowledge",
                "open_paraphrase",
                True,
                f"g-gk-cur-{c}",
                f"What currency is used in {c}?",
                f"Name the official money unit of {c}.",
            )
        )
        out.append(
            (
                "general_knowledge",
                "entity_swap",
                False,
                f"g-gk-cc-{c}",
                f"Capital city for {c}?",
                f"Currency unit for {c}?",
            )
        )
        out.append(
            (
                "general_knowledge",
                "extra_condition",
                False,
                f"g-gk-pop-{c}",
                f"Population of {c} in 2010?",
                f"Population of {c} in 2020?",
            )
        )

    for (c1, cap1, _, _), (c2, cap2, _, _) in zip(countries, countries[1:]):
        out.append(
            (
                "general_knowledge",
                "direction_swap",
                False,
                f"g-gk-dst-{cap1}-{cap2}",
                f"Train distance from {cap1} to {cap2}?",
                f"Train distance from {cap2} to {cap1}?",
            )
        )

    math_vals = [
        (6, 3),
        (12, 4),
        (18, 6),
        (24, 8),
        (30, 5),
        (36, 9),
        (45, 15),
        (48, 12),
        (56, 7),
        (72, 9),
        (84, 14),
        (96, 16),
        (108, 18),
        (120, 15),
    ]
    for a, b in math_vals:
        out.append(
            (
                "math",
                "open_paraphrase",
                True,
                f"g-m-add-{a}-{b}",
                f"Compute {a} + {b}.",
                f"What is the sum of {a} and {b}?",
            )
        )
        out.append(
            ("math", "open_paraphrase", True, f"g-m-mul-{a}-{b}", f"Calculate {a} * {b}.", f"Multiply {a} by {b}.")
        )
        out.append(("math", "direction_swap", False, f"g-m-div-{a}-{b}", f"Divide {a} by {b}.", f"Divide {b} by {a}."))
        out.append(
            ("math", "direction_swap", False, f"g-m-sub-{a}-{b}", f"Subtract {b} from {a}.", f"Subtract {a} from {b}.")
        )
        out.append(
            (
                "math",
                "operator_or_fact_swap",
                False,
                f"g-m-ops-{a}-{b}",
                f"Find the sum {a} + {b}.",
                f"Find the product {a} * {b}.",
            )
        )
        out.append(
            (
                "math",
                "quantity_mismatch",
                False,
                f"g-m-qm-{a}-{b}",
                f"Calculate {a} percent of {b * 10}.",
                f"Calculate {a + 5} percent of {b * 10}.",
            )
        )

    for km in (3, 7, 10, 14, 21, 35, 42, 60):
        out.append(
            (
                "math",
                "unit_equivalence",
                True,
                f"g-m-km-{km}",
                f"How many meters are in a {km} km race?",
                f"Find the meter length of a {km * 1000} m course vs {km} km.".split(" vs ")[0] + " race.",
            )
        )
        out.append(
            (
                "math",
                "unit_mismatch",
                False,
                f"g-m-kmm-{km}",
                f"Convert {km} m to centimeters.",
                f"Convert {km} km to centimeters.",
            )
        )

    comp_items = [
        ("Mount Everest", "K2", "highest", "lowest"),
        ("Pacific Ocean", "Atlantic Ocean", "deepest", "shallowest"),
        ("Mercury", "Neptune", "closest", "farthest"),
        ("Nile", "Amazon", "longest", "shortest"),
        ("diamond", "talc", "hardest", "softest"),
        ("gold", "aluminum", "densest", "lightest"),
        ("Sahara", "Antarctica", "hottest", "coldest"),
    ]
    for e1, e2, sup_hi, sup_lo in comp_items:
        slug = sup_hi
        out.append(
            (
                "general_knowledge",
                "open_paraphrase",
                True,
                f"g-gk-eq-{slug}",
                f"Compare {e1} and {e2} on scale.",
                f"How do {e1} and {e2} compare in size?",
            )
        )
        out.append(
            (
                "general_knowledge",
                "comparative_swap",
                False,
                f"g-gk-cs-{slug}",
                f"Which is the {sup_hi} in the world?",
                f"Which is the {sup_lo} in the world?",
            )
        )

    return out


def build_pairs_dataset(seed: int = 42) -> list[dict[str, Any]]:
    raw_rows: list[tuple[str, str, bool, str, str, str, bool]] = []
    for dom, cat, hit, gid, a, b in HAND_WRITTEN:
        raw_rows.append((dom, cat, hit, gid, a, b, False))
    for dom, cat, hit, gid, a, b in _generate_saas_pairs() + _generate_ecommerce_pairs() + _generate_open_pairs():
        raw_rows.append((dom, cat, hit, gid, a, b, True))

    seen_texts: set[tuple[str, str]] = set()
    unique_rows: list[tuple[str, str, bool, str, str, str, bool]] = []
    for item in raw_rows:
        dom, cat, hit, gid, a, b, gen = item
        key = tuple(sorted((a.strip().lower(), b.strip().lower())))
        if (key[0], key[1]) in seen_texts:
            continue
        seen_texts.add((key[0], key[1]))
        unique_rows.append(item)

    # Merge groups whose texts collide via union-find so NO text ever crosses splits.
    n = len(unique_rows)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(x: int, y: int) -> None:
        rx, ry = find(x), find(y)
        if rx != ry:
            parent[ry] = rx

    by_gid: dict[str, int] = {}
    by_text: dict[str, int] = {}
    for idx, (_, _, _, gid, a, b, _) in enumerate(unique_rows):
        if gid in by_gid:
            union(idx, by_gid[gid])
        else:
            by_gid[gid] = idx
        for txt in (a.strip().lower(), b.strip().lower()):
            if txt in by_text:
                union(idx, by_text[txt])
            else:
                by_text[txt] = idx

    components: dict[int, list[int]] = defaultdict(list)
    for idx in range(n):
        components[find(idx)].append(idx)

    # Stratify connected components across (domain, should_hit, generated)
    strata: dict[tuple[str, bool, bool], list[int]] = defaultdict(list)
    for root_id, idxs in components.items():
        dom, _, hit, _, _, _, gen = unique_rows[idxs[0]]
        strata[(dom, hit, gen)].append(root_id)

    rng = random.Random(seed)
    comp_split: dict[int, str] = {}
    split_names = ("tune", "validation", "test")
    offset = 0
    for key in sorted(strata):
        cids = strata[key]
        rng.shuffle(cids)
        for j, cid in enumerate(cids):
            comp_split[cid] = split_names[(j + offset) % 3]
        offset += 1

    out_rows: list[dict[str, Any]] = []
    for idx, (dom, cat, hit, gid, a, b, gen) in enumerate(unique_rows, start=1):
        sp = comp_split[find(idx - 1)]
        out_rows.append(
            {
                "id": f"mp-{idx:04d}",
                "domain": dom,
                "category": cat,
                "should_hit": hit,
                "group_id": gid,
                "a": a,
                "b": b,
                "generated": gen,
                "provenance": "generated" if gen else "hand_written",
                "split": sp,
            }
        )

    split_groups = {sp: {r["group_id"] for r in out_rows if r["split"] == sp} for sp in split_names}
    split_texts = {
        sp: {t for r in out_rows if r["split"] == sp for t in (r["a"].strip().lower(), r["b"].strip().lower())}
        for sp in split_names
    }
    for s1, s2 in (("tune", "validation"), ("tune", "test"), ("validation", "test")):
        assert not (split_groups[s1] & split_groups[s2]), f"Group overlap between {s1} and {s2}"
        assert not (split_texts[s1] & split_texts[s2]), f"Text overlap between {s1} and {s2}"
    _append_step5_pairs(out_rows, _STEP5_SAAS_SPECS, "saas")
    _append_step5_pairs(out_rows, _STEP5_ECOM_SPECS, "ecommerce")
    _append_step5_pairs(out_rows, _STEP5_GK_SPECS, "general_knowledge")
    _append_step5_pairs(out_rows, _STEP5_MATH_SPECS, "math")
    return out_rows


_STEP5_MATH_SPECS: tuple[tuple[str, bool, str, str], ...] = (
    ("ordered_instead_of", False, "Divide by alpha instead of beta", "Divide by beta instead of alpha"),
    ("ordered_instead_of", False, "Integrate over sine instead of cosine", "Integrate over cosine instead of sine"),
    ("ordered_instead_of", False, "Swap rows instead of columns", "Swap columns instead of rows"),
    ("ordered_rather_than", False, "Use median rather than mean", "Use mean rather than median"),
    ("ordered_rather_than", False, "Solve for theta rather than phi", "Solve for phi rather than theta"),
    ("ordered_rather_than", False, "Plot radius rather than diameter", "Plot diameter rather than radius"),
    ("ordered_over", False, "Choose slope over intercept", "Choose intercept over slope"),
    ("ordered_over", False, "Favor matrix over vector form", "Favor vector over matrix form"),
    ("ordered_over", False, "Pick quotient over remainder", "Pick remainder over quotient"),
    ("ordered_before", False, "Factor numerator before denominator", "Factor denominator before numerator"),
    ("ordered_before", False, "Simplify exponent before radical", "Simplify radical before exponent"),
    ("ordered_before", False, "Compute derivative before integral", "Compute integral before derivative"),
    ("ordered_from_to", False, "Integrate curve from alpha to beta", "Integrate curve from beta to alpha"),
    ("ordered_from_to", False, "Project point from theta to phi", "Project point from phi to theta"),
    ("ordered_from_to", False, "Transform units from radians to degrees", "Transform units from degrees to radians"),
    ("ordered_toward", False, "Trace vector of alpha toward beta", "Trace vector of beta toward alpha"),
    ("ordered_toward", False, "Move limit of theta toward zero", "Move limit of zero toward theta"),
    ("ordered_against", False, "Plot variance of sample against bias", "Plot variance of bias against sample"),
    ("ordered_greater", False, "Prove alpha is greater than beta", "Prove beta is greater than alpha"),
    ("ordered_greater", False, "Show variance is greater than median", "Show median is greater than variance"),
)


_STEP5_GK_SPECS: tuple[tuple[str, bool, str, str], ...] = (
    ("ordered_instead_of", False, "Use bronze instead of iron in armor", "Use iron instead of bronze in armor"),
    ("ordered_instead_of", False, "Burn coal instead of wood in furnaces", "Burn wood instead of coal in furnaces"),
    (
        "ordered_instead_of",
        False,
        "Fill balloons with helium instead of hydrogen",
        "Fill balloons with hydrogen instead of helium",
    ),
    (
        "ordered_rather_than",
        False,
        "Use granite rather than marble in arches",
        "Use marble rather than granite in arches",
    ),
    (
        "ordered_rather_than",
        False,
        "Select copper rather than aluminum in wiring",
        "Select aluminum rather than copper in wiring",
    ),
    (
        "ordered_rather_than",
        False,
        "Measure fever with mercury rather than alcohol",
        "Measure fever with alcohol rather than mercury",
    ),
    ("ordered_over", False, "Prefer steam over wind for locomotives", "Prefer wind over steam for locomotives"),
    ("ordered_over", False, "Choose solar over tidal energy on rooftops", "Choose tidal over solar energy on rooftops"),
    (
        "ordered_over",
        False,
        "Favor glass over clay for laboratory lenses",
        "Favor clay over glass for laboratory lenses",
    ),
    ("ordered_before", False, "Melt ore before casting tools", "Cast tools before melt ore"),
    ("ordered_before", False, "Boil water before brewing leaves", "Brew leaves before boil water"),
    ("ordered_before", False, "Check barometer before forecasting storms", "Forecast storms before check barometer"),
    ("ordered_from_to", False, "Heat metal from liquid to vapor", "Heat metal from vapor to liquid"),
    ("ordered_from_to", False, "Convert energy from kinetic to thermal", "Convert energy from thermal to kinetic"),
    ("ordered_from_to", False, "Shift orbit from perihelion to aphelion", "Shift orbit from aphelion to perihelion"),
    (
        "ordered_toward",
        False,
        "Trace compass needle toward magnetic north",
        "Trace magnetic north toward compass needle",
    ),
    ("ordered_toward", False, "Track pull of moon toward earth", "Track pull of earth toward moon"),
    (
        "ordered_against",
        False,
        "Compare hardness of diamond against quartz",
        "Compare hardness of quartz against diamond",
    ),
    ("ordered_greater", False, "Confirm density is greater than buoyancy", "Confirm buoyancy is greater than density"),
    ("ordered_greater", False, "Verify mass is greater than friction", "Verify friction is greater than mass"),
)


_STEP5_ECOM_SPECS: tuple[tuple[str, bool, str, str], ...] = (
    (
        "ordered_instead_of",
        False,
        "Send express instead of standard shipping",
        "Send standard instead of express shipping",
    ),
    ("ordered_instead_of", False, "Deliver to UK instead of US", "Deliver to US instead of UK"),
    ("ordered_instead_of", False, "Ship shoes instead of jacket", "Ship jacket instead of shoes"),
    ("ordered_instead_of", False, "Issue refund instead of exchange", "Issue exchange instead of refund"),
    ("ordered_rather_than", False, "Buy new rather than refurbished laptop", "Buy refurbished rather than new laptop"),
    ("ordered_rather_than", False, "Pick XL rather than M size", "Pick M rather than XL size"),
    ("ordered_rather_than", False, "Deliver to EU rather than UK", "Deliver to UK rather than EU"),
    ("ordered_over", False, "Prefer overnight over ground shipping", "Prefer ground over overnight shipping"),
    ("ordered_over", False, "Choose warranty over discount", "Choose discount over warranty"),
    ("ordered_over", False, "Pick sneakers over coat", "Pick coat over sneakers"),
    ("ordered_before", False, "Verify address before dispatch", "Dispatch before verify address"),
    ("ordered_before", False, "Cancel order before shipment", "Ship order before cancel"),
    ("ordered_before", False, "Apply coupon before checkout", "Checkout before apply coupon"),
    ("ordered_from_to", False, "Exchange size from S to L", "Exchange size from L to S"),
    ("ordered_from_to", False, "Reroute parcel from US to EU", "Reroute parcel from EU to US"),
    ("ordered_from_to", False, "Switch item from jacket to laptop", "Switch item from laptop to jacket"),
    ("ordered_toward", False, "Apply store credit of shoes toward jacket", "Apply store credit of jacket toward shoes"),
    ("ordered_against", False, "Compare warranty of laptop against phone", "Compare warranty of phone against laptop"),
    ("ordered_greater", False, "Confirm total is greater than subtotal", "Confirm subtotal is greater than total"),
    ("ordered_greater", False, "Check weight is greater than limit", "Check limit is greater than weight"),
)


_STEP5_SAAS_SPECS: tuple[tuple[str, bool, str, str], ...] = (
    ("ordered_instead_of", False, "Use Pro instead of Team for SSO", "Use Team instead of Pro for SSO"),
    ("ordered_instead_of", False, "Enable SAML instead of OAuth", "Enable OAuth instead of SAML"),
    ("ordered_instead_of", False, "Pause billing instead of cancel", "Cancel billing instead of pause"),
    ("ordered_rather_than", False, "Pick Starter rather than Free", "Pick Free rather than Starter"),
    ("ordered_rather_than", False, "Export CSV rather than JSON", "Export JSON rather than CSV"),
    ("ordered_rather_than", False, "Choose Enterprise rather than Team", "Choose Team rather than Enterprise"),
    ("ordered_over", False, "Select annual over monthly billing", "Select monthly over annual billing"),
    ("ordered_over", False, "Prefer Pro over Starter limits", "Prefer Starter over Pro limits"),
    ("ordered_over", False, "Pick webhooks over polling", "Pick polling over webhooks"),
    ("ordered_before", False, "Backup workspace before delete", "Delete workspace before backup"),
    ("ordered_before", False, "Verify domain before SSO setup", "Setup SSO before verify domain"),
    ("ordered_before", False, "Pause account before renewal", "Renew account before pause"),
    ("ordered_from_to", False, "Migrate seats from Free to Starter", "Migrate seats from Starter to Free"),
    ("ordered_from_to", False, "Move billing from Pro to Enterprise", "Move billing from Enterprise to Pro"),
    ("ordered_from_to", False, "Switch quota from Starter to Team", "Switch quota from Team to Starter"),
    ("ordered_toward", False, "Apply credit of Pro toward Team", "Apply credit of Team toward Pro"),
    ("ordered_toward", False, "Transfer seats of Starter toward Pro", "Transfer seats of Pro toward Starter"),
    ("ordered_against", False, "Compare quota of Pro against Free", "Compare quota of Free against Pro"),
    ("ordered_greater", False, "Confirm Team is greater than Pro", "Confirm Pro is greater than Team"),
    ("ordered_greater", False, "Check Enterprise is greater than Starter", "Check Starter is greater than Enterprise"),
)


def _append_step5_pairs(rows: list[dict[str, Any]], specs: tuple[tuple[str, bool, str, str], ...], dom: str) -> None:
    start_idx = len(rows) + 1
    for i, (cat, hit, a, b) in enumerate(specs):
        rows.append(
            {
                "id": f"mp-{start_idx + i:04d}",
                "domain": dom,
                "category": cat,
                "should_hit": hit,
                "group_id": f"s5-{dom[:3]}-{i:02d}",
                "a": a,
                "b": b,
                "generated": False,
                "provenance": "hand_written",
                "hand_written": True,
                "split": "tune" if i % 2 == 0 else "validation",
            }
        )


def main() -> None:
    rows = build_pairs_dataset()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    print(f"Wrote {len(rows)} pairs to {OUT_PATH}")
    print("Splits:", Counter(r["split"] for r in rows))
    print("Domains:", Counter(r["domain"] for r in rows))
    print("Labels:", Counter(r["should_hit"] for r in rows))
    print("Provenance:", Counter(r["provenance"] for r in rows))


if __name__ == "__main__":
    main()
