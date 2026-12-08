import { useEffect, useState } from 'react';
import { motion, useMotionTemplate, useMotionValue, useReducedMotion, useScroll, useSpring } from 'motion/react';
import { ArrowLeftRight, ArrowUpRight } from 'lucide-react';

export function PageEffects() {
  const reduced = useReducedMotion();
  const [enabled, setEnabled] = useState(false);
  const [visible, setVisible] = useState(false);
  const [mode, setMode] = useState('default');
  const [pressed, setPressed] = useState(false);
  const x = useMotionValue(-1000), y = useMotionValue(-1000);
  const followX = useSpring(x, { stiffness: 520, damping: 35, mass: .35 });
  const followY = useSpring(y, { stiffness: 520, damping: 35, mass: .35 });
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 150, damping: 30 });
  const spotlight = useMotionTemplate`radial-gradient(260px circle at ${x}px ${y}px, #000 0%, transparent 100%)`;

  useEffect(() => {
    const media = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setEnabled(media.matches && !reduced);
    update(); media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [reduced]);

  useEffect(() => {
    setVisible(false); setPressed(false);
    if (!enabled) return;
    const root = document.documentElement;
    const hide = () => { setVisible(false); setPressed(false); root.classList.remove('custom-cursor-enabled'); };
    const inspect = target => {
      if (!(target instanceof Element)) return;
      // Keep the native cursor for map gestures, form editing, and unavailable controls.
      const native = target.closest('.leaflet-container, input:not([type="range"]), textarea, [contenteditable="true"], button:disabled');
      if (native) { hide(); return; }
      root.classList.add('custom-cursor-enabled'); setVisible(true);
      setMode(target.closest('input[type="range"]') ? 'drag' : target.closest('button, a, summary, [role="tab"]') ? 'interactive' : 'default');
    };
    const move = event => {
      if (event.pointerType !== 'mouse') { hide(); return; }
      if (!root.classList.contains('custom-cursor-enabled')) { followX.jump(event.clientX); followY.jump(event.clientY); }
      x.set(event.clientX); y.set(event.clientY); inspect(event.target);
    };
    const hover = event => { if (event.pointerType === 'mouse' && root.classList.contains('custom-cursor-enabled')) inspect(event.target); };
    const down = event => { if (event.pointerType === 'mouse') setPressed(true); };
    const up = () => setPressed(false);
    const keyboard = event => { if (event.key === 'Tab') hide(); };
    const leave = event => { if (!event.relatedTarget) hide(); };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerover', hover, { passive: true });
    window.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', hide, { passive: true });
    window.addEventListener('blur', hide);
    document.addEventListener('pointerout', leave, { passive: true });
    document.addEventListener('keydown', keyboard);
    return () => {
      root.classList.remove('custom-cursor-enabled');
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerover', hover);
      window.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', hide); window.removeEventListener('blur', hide);
      document.removeEventListener('pointerout', leave); document.removeEventListener('keydown', keyboard);
    };
  }, [enabled, x, y, followX, followY]);

  return <>
    <div className="background-grid" aria-hidden="true" />
    {enabled && <motion.div className="grid-spotlight" aria-hidden="true" style={{ maskImage: spotlight, WebkitMaskImage: spotlight }} />}
    <motion.div className="scroll-progress" aria-hidden="true" style={{ scaleX: reduced ? scrollYProgress : progress }} />
    {enabled && <div className="cursor-layer" aria-hidden="true">
      <motion.div className="cursor-dot" style={{ x, y }} animate={{ opacity: visible && mode === 'default' ? 1 : 0 }} transition={{ duration: .12 }} />
      <motion.div className="cursor-ring" data-mode={mode} data-pressed={pressed} style={{ x: followX, y: followY }} animate={{ opacity: visible ? 1 : 0, scale: pressed ? .8 : mode === 'default' ? 1 : 1.5 }} transition={{ type: 'spring', stiffness: 420, damping: 28 }}>
        <ArrowUpRight className="cursor-link-icon" size={14} strokeWidth={1.5} />
        <ArrowLeftRight className="cursor-drag-icon" size={14} strokeWidth={1.5} />
      </motion.div>
    </div>}
  </>;
}

export function RevealCard({ children, className, index = 0 }) {
  const reduced = useReducedMotion();
  const tiltX = useMotionValue(0), tiltY = useMotionValue(0);
  const rotateX = useSpring(tiltX, { stiffness: 180, damping: 24 });
  const rotateY = useSpring(tiltY, { stiffness: 180, damping: 24 });
  const hover = event => {
    if (reduced || event.pointerType !== 'mouse' || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const dy = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    tiltX.set((.5 - dy) * 5); tiltY.set((dx - .5) * 5);
    event.currentTarget.style.setProperty('--spotlight-x', `${dx * 100}%`);
    event.currentTarget.style.setProperty('--spotlight-y', `${dy * 100}%`);
  };
  return <motion.div className="card-reveal" initial={reduced ? false : { opacity: 0, y: 50, scale: .96, filter: 'blur(5px)' }} whileInView={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }} viewport={{ once: true, amount: .25 }} transition={{ duration: reduced ? 0 : .75, delay: reduced ? 0 : index * .13, ease: [.16, 1, .3, 1] }}>
    <motion.div className={className} style={reduced ? {} : { rotateX, rotateY, transformPerspective: 1000 }} whileHover={reduced ? {} : { y: -6 }} transition={{ type: 'spring', stiffness: 260, damping: 24 }} onPointerMove={hover} onPointerLeave={() => { tiltX.set(0); tiltY.set(0); }}>{children}</motion.div>
  </motion.div>;
}
