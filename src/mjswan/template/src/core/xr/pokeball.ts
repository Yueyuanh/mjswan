import type { PanelHit, XrPanelPage } from './panel';

/** Canvas artwork keeps the immersive menu self-contained and resolution independent. */
export function paintPokeball(
  ctx: CanvasRenderingContext2D, page: XrPanelPage | undefined, open: boolean,
  action: string | null, selected: PanelHit, progress: number,
): void {
  ctx.clearRect(0, 0, 1024, 1024);
  ctx.save();
  ctx.translate(512, 512);
  ctx.beginPath(); ctx.arc(0, 0, 496, 0, Math.PI * 2); ctx.clip();
  const red = ctx.createLinearGradient(-300, -500, 300, 80);
  red.addColorStop(0, '#ff655c'); red.addColorStop(0.6, '#df2335'); red.addColorStop(1, '#a80d27');
  ctx.fillStyle = red; ctx.fillRect(-512, -512, 1024, 512);
  const white = ctx.createLinearGradient(-300, 0, 350, 512);
  white.addColorStop(0, '#ffffff'); white.addColorStop(1, '#cfd8e4');
  ctx.fillStyle = white; ctx.fillRect(-512, 0, 1024, 512);
  ctx.fillStyle = '#172235'; ctx.fillRect(-512, -25, 1024, 50);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  if (open) {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4 - Math.PI / 2;
      const button = page?.buttons[i];
      const upper = Math.sin(angle) < -0.01;
      ctx.beginPath();
      ctx.arc(0, 0, 486, angle - Math.PI / 8 + 0.014, angle + Math.PI / 8 - 0.014);
      ctx.arc(0, 0, 318, angle + Math.PI / 8 - 0.014, angle - Math.PI / 8 + 0.014, true);
      ctx.closePath();
      ctx.fillStyle = button?.id === action ? '#ffd464' : upper ? 'rgba(105,0,18,.18)' : 'rgba(255,255,255,.65)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(23,34,53,.25)'; ctx.lineWidth = 3; ctx.stroke();
      if (selected === i && progress > 0) {
        ctx.strokeStyle = '#ffd464'; ctx.lineWidth = 12;
        ctx.beginPath(); ctx.arc(0, 0, 475, angle - Math.PI / 8, angle - Math.PI / 8 + Math.PI / 4 * progress); ctx.stroke();
      }
      ctx.fillStyle = button?.id === action || !upper ? '#172235' : '#ffffff';
      ctx.font = '600 40px system-ui, sans-serif';
      const label = button?.label ?? '';
      const width = Math.abs(Math.cos(angle)) > 0.9 ? 165 : 240;
      const words = label.split(' ');
      const lines = words.length > 1 && ctx.measureText(label).width > width ? words : [label];
      for (const [line, text] of lines.entries()) {
        ctx.fillText(text, Math.cos(angle) * 401, Math.sin(angle) * 401 + (line - (lines.length - 1) / 2) * 42, width);
      }
    }
    ctx.fillStyle = '#fff8f1'; ctx.font = '700 45px system-ui, sans-serif';
    ctx.fillText(`${page?.label ?? ''} >`, 0, -215, 350);
    ctx.fillStyle = '#ad1b2d'; ctx.fillText('STOP', 0, 215);
  }
  const radius = open ? 110 : 160;
  ctx.fillStyle = '#172235'; ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
  const center = ctx.createRadialGradient(-30, -40, 5, 0, 0, radius);
  center.addColorStop(0, '#ffffff'); center.addColorStop(1, '#c4cfdd');
  ctx.fillStyle = center; ctx.beginPath(); ctx.arc(0, 0, radius - 20, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#172235'; ctx.lineWidth = 12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(-32, open ? -12 : 12); ctx.lineTo(0, open ? 16 : -16); ctx.lineTo(32, open ? -12 : 12); ctx.stroke();
  ctx.strokeStyle = '#172235'; ctx.lineWidth = 20;
  ctx.beginPath(); ctx.arc(0, 0, 493, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, 476, Math.PI * 1.05, Math.PI * 1.85); ctx.stroke();
  ctx.restore();
}
