import { useId, useState } from 'react';
import { Info } from 'lucide-react';

export default function InfoTip({ label, children, align = 'start' }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const open = !dismissed && (hovered || focused || pinned);

  return <span
    className="info-tip"
    data-align={align}
    onPointerEnter={event => {
      if (event.pointerType === 'touch') return;
      setHovered(true);
      setDismissed(false);
    }}
    onPointerLeave={() => setHovered(false)}
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget)) return;
      setFocused(false);
      setPinned(false);
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      setDismissed(true);
      setPinned(false);
    }}
  >
    <button
      type="button"
      className="info-tip-button"
      aria-label={label}
      aria-describedby={id}
      onFocus={event => {
        setFocused(event.currentTarget.matches(':focus-visible'));
        setDismissed(false);
      }}
      onClick={() => {
        setDismissed(pinned);
        setPinned(!pinned);
      }}
    ><Info size={16} strokeWidth={1.7} aria-hidden="true" /></button>
    <span className="info-tip-box" id={id} role="tooltip" hidden={!open}>{children}</span>
  </span>;
}
