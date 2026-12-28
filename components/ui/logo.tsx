/** An egg with two nest strands, in the user's own primary colour. */
export function Logo({ size = 31, className }: { size?: number; className?: string }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={`shrink-0 ${className ?? ""}`}>
    <path d="M16 1C23 1 29 10.6 29 18.2 29 25.8 23.4 31 16 31S3 25.8 3 18.2C3 10.6 9 1 16 1Z" className="fill-primary stroke-primary-border" />
    <path d="M8.9 15.4c1.95-2.7 5.15-2.7 7.1 0s5.15 2.7 7.1 0M8.9 21.6c1.95-2.7 5.15-2.7 7.1 0s5.15 2.7 7.1 0"
      fill="none" className="stroke-on-primary" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}
