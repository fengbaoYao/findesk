/**
 * Global ambient drifting glow background layer shared across all routes.
 * Renders oversized low-opacity indigo, sky, and violet orbs that gently breathe
 * behind semi-transparent tonal surfaces without distracting from reading.
 */
export function AmbientGlow() {
  return (
    <div
      aria-hidden="true"
      className="ambient-glow-layer pointer-events-none fixed inset-0 -z-10 overflow-hidden"
    >
      <div className="ambient-orb ambient-orb-a" />
      <div className="ambient-orb ambient-orb-b" />
      <div className="ambient-orb ambient-orb-c" />
    </div>
  );
}
