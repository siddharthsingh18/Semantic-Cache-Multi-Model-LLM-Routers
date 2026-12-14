import { BrandIllustrationArtwork } from "./BrandIllustrationsArtwork";

export type BrandIllustrationVariant =
  "empty-dashboard" | "no-log-rows" | "offline" | "server-error" | "unauthorised";

export interface BrandIllustrationProps {
  variant: BrandIllustrationVariant;
  size?: number;
  label?: string;
  className?: string;
}

/**
 * Original vector illustrations in Oriel's prismatic lens style using CSS token
 * gradients across calm empty, offline, fault, and auth-required states.
 */
export function BrandIllustration({
  variant,
  size = 96,
  label,
  className,
}: BrandIllustrationProps) {
  return (
    <BrandIllustrationArtwork className={className} label={label} size={size} variant={variant} />
  );
}
