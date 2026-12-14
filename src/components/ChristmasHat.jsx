import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { isChristmasSeason } from '../utils/season.js';
import './ChristmasHat.css';

// A Father Christmas hat that sits on the B of WEB in the navbar logo during the
// Christmas season (see utils/season.js). Its bobble swings gently (GSAP);
// visitors who ask for less motion see it still.

function ChristmasHat() {
  const hatRef = useRef(null);
  const show = isChristmasSeason();

  useEffect(() => {
    const hat = hatRef.current;
    if (!hat) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const ctx = gsap.context(() => {
      // The whole hat sways a little, as if worn
      gsap.to(hat, {
        rotation: 6,
        duration: 1.8,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        transformOrigin: '40% 90%',
      });
      // The bobble swings a bit more
      gsap.to(hat.querySelector('.xmas-hat-tip'), {
        rotation: 10,
        duration: 1.1,
        ease: 'sine.inOut',
        yoyo: true,
        repeat: -1,
        transformOrigin: '20% 90%',
      });
    }, hat);

    return () => ctx.revert();
  }, []);

  if (!show) return null;

  return (
    <span className="xmas-hat" ref={hatRef} aria-hidden="true">
      <svg viewBox="0 0 100 84" focusable="false">
        <defs>
          <linearGradient id="xmas-hat-red" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ef3b36" />
            <stop offset="1" stopColor="#b3121b" />
          </linearGradient>
        </defs>
        {/* Red hat, curling over to the right */}
        <g className="xmas-hat-tip">
          <path
            d="M14 62 C 22 30, 46 10, 72 12 C 88 13, 97 24, 92 38 C 86 29, 77 27, 70 32 C 62 39, 70 52, 76 62 Z"
            fill="url(#xmas-hat-red)"
          />
          <path d="M30 40 C 40 26, 56 18, 70 18" stroke="#ff7a6e" strokeWidth="3" fill="none" strokeLinecap="round" opacity="0.6" />
          {/* White bobble */}
          <circle cx="91" cy="40" r="9" fill="#ffffff" />
          <circle cx="88" cy="37" r="3" fill="#e9eef3" />
        </g>
        {/* White fur band */}
        <rect x="6" y="58" width="76" height="20" rx="10" fill="#ffffff" />
        <circle cx="18" cy="66" r="2" fill="#e4eaf0" />
        <circle cx="34" cy="70" r="2" fill="#e4eaf0" />
        <circle cx="52" cy="65" r="2" fill="#e4eaf0" />
        <circle cx="68" cy="70" r="2" fill="#e4eaf0" />
      </svg>
    </span>
  );
}

export default ChristmasHat;
