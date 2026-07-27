import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Stars } from '@react-three/drei';
import * as THREE from 'three';

const PARTICLE_COUNT = 3000;
const RADIUS = 2.35;

/** 斐波那契球面粒子（象牙/灰绿双色） */
function ParticleSphere() {
  const { positions, colors } = useMemo(() => {
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    const colors = new Float32Array(PARTICLE_COUNT * 3);
    const ivory = new THREE.Color('#FAF8F2');
    const sage = new THREE.Color('#8FAF9C');
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const y = 1 - (i / (PARTICLE_COUNT - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = ga * i;
      positions[i * 3] = Math.cos(theta) * r * RADIUS;
      positions[i * 3 + 1] = y * RADIUS;
      positions[i * 3 + 2] = Math.sin(theta) * r * RADIUS;
      const c = Math.random() < 0.72 ? ivory : sage;
      const dim = 0.45 + Math.random() * 0.55;
      colors[i * 3] = c.r * dim;
      colors[i * 3 + 1] = c.g * dim;
      colors[i * 3 + 2] = c.b * dim;
    }
    return { positions, colors };
  }, []);

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={0.022}
        vertexColors
        transparent
        opacity={0.9}
        sizeAttenuation
        depthWrite={false}
      />
    </points>
  );
}

/** 琥珀金发光轨道弧线（additive blending） */
function OrbitArc({
  radiusX,
  radiusY,
  rotation,
  arc,
  color = '#C98A2D',
}: {
  radiusX: number;
  radiusY: number;
  rotation: [number, number, number];
  arc: [number, number];
  color?: string;
}) {
  const lines = useMemo(() => {
    const curve = new THREE.EllipseCurve(0, 0, radiusX, radiusY, arc[0], arc[1], false, 0);
    const pts = curve.getPoints(120).map((p) => new THREE.Vector3(p.x, p.y, 0));
    const geometry = new THREE.BufferGeometry().setFromPoints(pts);
    const core = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    const halo = new THREE.Line(
      geometry.clone(),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    halo.scale.setScalar(1.015);
    return [core, halo];
  }, [radiusX, radiusY, arc, color]);

  return (
    <group rotation={rotation}>
      {lines.map((l, i) => (
        <primitive key={i} object={l} />
      ))}
    </group>
  );
}

function GlobeScene() {
  const group = useRef<THREE.Group>(null);
  const progress = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    // 入场：scale 0.6→1 + 透明度渐显（1.4s）
    progress.current = Math.min(progress.current + delta / 1.4, 1);
    const p = 1 - Math.pow(1 - progress.current, 3);
    g.scale.setScalar(0.6 + 0.4 * p);
    // 常驻慢自转
    g.rotation.y += delta * 0.12;
    // 鼠标视差 ±8°（lerp 0.05）
    pointer.current.x = state.pointer.x;
    pointer.current.y = state.pointer.y;
    const targetX = pointer.current.y * (Math.PI / 22.5);
    const targetZ = pointer.current.x * (Math.PI / 22.5) * 0.5;
    g.rotation.x += (targetX - g.rotation.x) * 0.05;
    g.rotation.z += (targetZ - g.rotation.z) * 0.05;
  });

  return (
    <group ref={group} rotation={[0.18, 0, -0.08]}>
      <ParticleSphere />
      <OrbitArc radiusX={RADIUS * 1.28} radiusY={RADIUS * 0.4} rotation={[Math.PI / 2.4, 0, 0.4]} arc={[-0.6, 3.6]} />
      <OrbitArc radiusX={RADIUS * 1.45} radiusY={RADIUS * 0.52} rotation={[Math.PI / 1.9, 0.3, -0.5]} arc={[1.8, 5.6]} color="#D97B2B" />
      <OrbitArc radiusX={RADIUS * 1.12} radiusY={RADIUS * 0.32} rotation={[Math.PI / 2.1, -0.4, 0.9]} arc={[3.2, 6.8]} color="#E4A04A" />
    </group>
  );
}

export default function Globe({ active = true }: { active?: boolean }) {
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      camera={{ position: [0, 0, 6.4], fov: 42 }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
    >
      <Stars radius={30} depth={40} count={1200} factor={2} saturation={0} fade speed={0.4} />
      <GlobeScene />
    </Canvas>
  );
}
