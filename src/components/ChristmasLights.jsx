import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { isChristmasSeason } from '../utils/season.js';
import './ChristmasLights.css';

// A string of coloured Christmas lights hanging under the navbar during the
// Christmas season (see utils/season.js). The bulbs twinkle on and off in a
// random order (GSAP). Nothing in it can be clicked, and visitors who ask for
// less motion see the lights lit but still.

// Enough loops of wire to cross a 2560px screen; extra ones are cut off.
const BULB_COUNT = 48;
const COLOURS = ['red', 'gold', 'green', 'blue', 'pink'];

function ChristmasLights() {
  const stringRef = useRef(null);
  const show = isChristmasSeason();

  useEffect(() => {
    const string = stringRef.current;
    if (!string) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const ctx = gsap.context(() => {
      gsap.to('.xmas-bulb-glow', {
        opacity: 0.15,
        duration: 0.7,
        ease: 'sine.inOut',
        stagger: { each: 0.09, from: 'random', repeat: -1, yoyo: true },
      });
      gsap.to('.xmas-bulb-glass', {
        opacity: 0.55,
        duration: 0.7,
        ease: 'sine.inOut',
        stagger: { each: 0.09, from: 'random', repeat: -1, yoyo: true },
      });
    }, string);

    return () => ctx.revert();
  }, []);

  if (!show) return null;

  return (
    <div className="xmas-lights" ref={stringRef} aria-hidden="true">
      {Array.from({ length: BULB_COUNT }, (_, index) => (
        <svg
          className={`xmas-bulb is-${COLOURS[index % COLOURS.length]}`}
          viewBox="0 0 56 30"
          focusable="false"
          key={index}
        >
          {/* A loop of dark wire sagging between two hooks */}
          <path d="M0 2 Q 28 14 56 2" className="xmas-wire" />
          {/* The bulb hangs from the lowest point of the loop */}
          <circle cx="28" cy="18" r="9" className="xmas-bulb-glow" />
          <rect x="25" y="7" width="6" height="5" rx="1" className="xmas-bulb-cap" />
          <ellipse cx="28" cy="18" rx="4.2" ry="6" className="xmas-bulb-glass" />
          <ellipse cx="26.6" cy="15.6" rx="1.2" ry="2" className="xmas-bulb-shine" />
        </svg>
      ))}
    </div>
  );
}

export default ChristmasLights;
