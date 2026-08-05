import { useId, useRef, useState, type PointerEvent } from 'react';
import { Button } from '../../components';
import styles from './SignaturePad.module.css';

/** Of the picture, not of the screen. So turning the phone does not spoil a signature. */
const WIDTH = 900;
const HEIGHT = 360;

interface SignaturePadProps {
  /** Gets a PNG after each line, and null when the signature is cleared. */
  onChange: (signature: Blob | null) => void;
}

/** A place to sign with a finger, a pen or a mouse. */
export function SignaturePad({ onChange }: SignaturePadProps) {
  const labelId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  /** The end of the line, while somebody is drawing one. */
  const pen = useRef<{ x: number; y: number }>(undefined);
  const [signed, setSigned] = useState(false);

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary) return; // The palm of the hand, or a second finger.
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = event.currentTarget.getContext('2d');
    if (context && !signed) {
      context.fillStyle = 'white';
      context.fillRect(0, 0, WIDTH, HEIGHT);
    }
    pen.current = pointOf(event);
    draw(event); // A tap makes a dot.
  }

  function draw(event: PointerEvent<HTMLCanvasElement>) {
    const from = pen.current;
    const context = event.currentTarget.getContext('2d');
    if (!event.isPrimary || !from || !context) return;
    const to = pointOf(event);
    context.lineWidth = 5;
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    pen.current = to;
  }

  function end(event: PointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary || !pen.current) return;
    pen.current = undefined;
    setSigned(true);
    canvas.current?.toBlob(onChange, 'image/png');
  }

  function clear() {
    canvas.current?.getContext('2d')?.clearRect(0, 0, WIDTH, HEIGHT);
    setSigned(false);
    onChange(null);
  }

  return (
    <div className={styles.pad} role="group" aria-labelledby={labelId}>
      <div className={styles.head}>
        <span className={styles.label} id={labelId}>
          Signature
        </span>
        <Button variant="quiet" disabled={!signed} onClick={clear}>
          Clear
        </Button>
      </div>
      <canvas
        ref={canvas}
        className={styles.canvas}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label={signed ? 'Signed' : 'Not signed yet'}
        onPointerDown={begin}
        onPointerMove={draw}
        onPointerUp={end}
        onPointerCancel={end}
      />
      <p className={styles.hint}>The person who takes the goods signs here with a finger</p>
    </div>
  );
}

function pointOf(event: PointerEvent<HTMLCanvasElement>) {
  const box = event.currentTarget.getBoundingClientRect();
  return {
    x: ((event.clientX - box.left) / box.width) * WIDTH,
    y: ((event.clientY - box.top) / box.height) * HEIGHT,
  };
}
