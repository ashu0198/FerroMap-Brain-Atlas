import { Canvas } from '@react-three/fiber';
import { Float, Html, Sparkles } from '@react-three/drei';
import { useMemo } from 'react';
import { GROUP_META } from '../constants';

function ExpressionHalo({ rows = [] }) {
  const beacons = useMemo(() => {
    return rows.slice(0, 8).map((row, index) => {
      const angle = (index / Math.max(rows.slice(0, 8).length, 1)) * Math.PI * 2;
      const radius = 2.45 + (index % 3) * 0.28;
      return {
        key: `${row.gene}-${row.category}-${row.atlas_region}-${index}`,
        color: GROUP_META[row.category]?.color || GROUP_META.combined.color,
        position: [Math.cos(angle) * radius, Math.sin(angle) * (1.3 + (index % 2) * 0.2), -0.4 + (index % 4) * 0.18],
      };
    });
  }, [rows]);

  return (
    <group>
      {beacons.map((beacon) => (
        <group key={beacon.key} position={beacon.position}>
          <mesh>
            <sphereGeometry args={[0.14, 18, 18]} />
            <meshStandardMaterial color={beacon.color} emissive={beacon.color} emissiveIntensity={1.5} />
          </mesh>
          <pointLight color={beacon.color} intensity={0.5} distance={1.9} />
        </group>
      ))}
    </group>
  );
}

function SceneShell({ rows }) {
  return (
    <Float speed={1} rotationIntensity={0.08} floatIntensity={0.16}>
      <group>
        <mesh rotation={[0.3, 0.18, -0.12]}>
          <sphereGeometry args={[4.35, 72, 72]} />
          <meshPhysicalMaterial
            color="#f5fbff"
            wireframe
            transparent
            opacity={0.24}
            roughness={0.4}
            metalness={0.08}
          />
        </mesh>

        <mesh rotation={[Math.PI / 2.4, 0, 0]}>
          <torusGeometry args={[3.55, 0.03, 18, 120]} />
          <meshStandardMaterial color="#86d4ff" emissive="#86d4ff" emissiveIntensity={0.7} />
        </mesh>

        <mesh rotation={[0, Math.PI / 2.2, 0]}>
          <torusGeometry args={[2.95, 0.03, 18, 120]} />
          <meshStandardMaterial color="#8ed6c1" emissive="#8ed6c1" emissiveIntensity={0.7} />
        </mesh>

        <mesh rotation={[0.7, 0.2, 0.35]}>
          <torusGeometry args={[2.4, 0.03, 18, 120]} />
          <meshStandardMaterial color="#f3c87a" emissive="#f3c87a" emissiveIntensity={0.62} />
        </mesh>

        <mesh>
          <circleGeometry args={[1.95, 72]} />
          <meshBasicMaterial color="#f7fbff" transparent opacity={0.22} />
        </mesh>

        <ExpressionHalo rows={rows} />
      </group>
    </Float>
  );
}

export default function BrainScene({ rows, loading }) {
  return (
    <div className="brain-canvas">
      <Canvas
        dpr={[1, 1.8]}
        gl={{ antialias: true, alpha: true }}
        camera={{ position: [0, 0, 12], fov: 34 }}
        onCreated={({ gl }) => gl.setClearColor(0xffffff, 0)}
      >
        <ambientLight intensity={0.9} />
        <directionalLight position={[6, 7, 8]} intensity={1.1} color="#ffffff" />
        <pointLight position={[-7, -2, 4]} intensity={0.85} color="#b4f7ed" />
        <Sparkles count={34} scale={[13, 10, 8]} size={3} speed={0.16} color="#d7f3ff" />

        <SceneShell rows={rows} />

        {loading && (
          <Html center>
            <div className="scene-placeholder">Loading expression field...</div>
          </Html>
        )}
      </Canvas>
    </div>
  );
}
