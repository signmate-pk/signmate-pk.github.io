import { Star } from "lucide-react";
import type { Stars as StarCount } from "../../learn/scoring";

/** Three stars, filled one by one with a small pop. */
export function Stars({ count, size = "large" }: { count: StarCount; size?: "large" | "small" }) {
  return (
    <span className={`stars stars--${size}`} role="img" aria-label={`${count} of 3 stars`}>
      {[0, 1, 2].map((i) => (
        <Star key={i} className={i < count ? "stars__star stars__star--on" : "stars__star"} style={{ animationDelay: `${i * 140}ms` }} aria-hidden="true" />
      ))}
    </span>
  );
}
