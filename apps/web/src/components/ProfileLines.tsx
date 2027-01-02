export function ProfileLines() {
  return (
    <svg
      className="profile-lines"
      viewBox="0 0 540 220"
      preserveAspectRatio="none"
      fill="none"
      aria-hidden="true"
    >
      {Array.from({ length: 16 }, (_, i) => (
        <path
          key={i}
          d="M0 260 C 125 235, 240 185, 252 78 S 365 -34, 580 -88"
          transform={`translate(${i * 15} ${i * 7})`}
        />
      ))}
    </svg>
  );
}
