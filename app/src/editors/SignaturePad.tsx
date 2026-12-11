import { useEffect, useRef, useState } from "react";
import { canvasToBlob } from "../utils";

/** Modal where the user draws a signature; returns a transparent PNG. */
export default function SignaturePad({ onDone, onCancel }: { onDone: (png: Blob) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [color, setColor] = useState("#0b2a8a");
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current!;
    c.width = 600;
    c.height = 220;
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 600, ((e.clientY - r.top) / r.height) * 220];
  };

  const down = (e: React.PointerEvent) => {
    drawing.current = true;
    (e.target as Element).setPointerCapture(e.pointerId);
    const ctx = ref.current!.getContext("2d")!;
    const [x, y] = pos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = color;
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const ctx = ref.current!.getContext("2d")!;
    const [x, y] = pos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setEmpty(false);
  };
  const up = () => (drawing.current = false);

  const clear = () => {
    ref.current!.getContext("2d")!.clearRect(0, 0, 600, 220);
    setEmpty(true);
  };

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Draw your signature</h3>
        <canvas
          ref={ref}
          className="sigpad"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerLeave={up}
        />
        <div className="row">
          <label>
            Ink <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
          <button className="btn" onClick={clear}>
            Clear
          </button>
          <span className="spacer" />
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={empty}
            onClick={async () => onDone(await canvasToBlob(ref.current!, "image/png"))}
          >
            Use signature
          </button>
        </div>
      </div>
    </div>
  );
}
