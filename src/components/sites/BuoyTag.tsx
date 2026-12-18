import { useEffect, useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { CanvasTexture, SRGBColorSpace } from 'three';

/**
 * Le nom d'une bouée, dessiné dans la scène (pilule blanche, texte marine ; marine plein pour la
 * bouée choisie) : toujours face à la caméra, de taille constante à l'écran, posé au-dessus de la
 * bouée, et touchable.
 */
export function BuoyTag({ label, chosen, height, onPick }: { label: string; chosen: boolean; height: number; onPick?: (e: ThreeEvent<MouseEvent>) => void }) {
  const { map, aspect } = useMemo(() => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('2d')!;
    const font = '600 40px Inter, system-ui, sans-serif';
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(label).width) + 48;
    c.width = w;
    c.height = 64;
    ctx.font = font;
    ctx.fillStyle = chosen ? '#012362' : '#ffffff';
    ctx.strokeStyle = '#012362';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, 60, 30);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = chosen ? '#ffffff' : '#012362';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w / 2, 34);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    return { map: t, aspect: w / 64 };
  }, [label, chosen]);
  useEffect(() => () => map.dispose(), [map]);
  return (
    <sprite center={[0.5, -0.4]} scale={[height * aspect, height, 1]} renderOrder={10} onClick={onPick}>
      <spriteMaterial map={map} sizeAttenuation={false} depthTest={false} depthWrite={false} fog={false} transparent />
    </sprite>
  );
}
