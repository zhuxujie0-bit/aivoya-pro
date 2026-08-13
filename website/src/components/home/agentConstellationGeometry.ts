const ORBIT_RADIUS_PERCENT = (175 / 640) * 100;

export function getAgentOrbitPosition(index: number, count: number) {
  const angleDeg = ((index + 0.5) / count) * 360 - 90;
  const angleRad = (angleDeg * Math.PI) / 180;

  return {
    angleDeg,
    leftPercent: 50 + Math.cos(angleRad) * ORBIT_RADIUS_PERCENT,
    topPercent: 50 + Math.sin(angleRad) * ORBIT_RADIUS_PERCENT,
  };
}
