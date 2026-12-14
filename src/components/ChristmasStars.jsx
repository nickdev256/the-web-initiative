import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { isChristmasSeason } from '../utils/season.js';
import './ChristmasStars.css';

// Christmas stars for the Home page (GSAP).
// - gold stars fall from the top of the screen to the bottom, swaying,
//   turning and twinkling as they go, then start again from the top
// - now and then a shooting star flies across the top of the screen
//
// Only shown in the Christmas season (1st December to 6th January), so it
// switches itself off afterwards. Nothing can be clicked or covered by it,
// and visitors who ask for less motion don't see it at all.

const STAR_COUNT_DESKTOP = 26;
const STAR_COUNT_PHONE = 12;


function Star() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 1.8l2.9 6.6 7.2.6-5.5 4.7 1.7 7-6.3-3.8-6.3 3.8 1.7-7L1.9 9l7.2-.6z" />
    </svg>
  );
}

function ChristmasStars() {
  const layerRef = useRef(null);
  const show = isChristmasSeason();

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const ctx = gsap.context(() => {
      const stars = gsap.utils.toArray('.xmas-star', layer);
      const phone = window.innerWidth < 760;

      stars.forEach((star, index) => {
        // Fewer stars on phones
        if (phone && index >= STAR_COUNT_PHONE) {
          star.style.display = 'none';
          return;
        }

        const inner = star.firstElementChild;
        const size = gsap.utils.random(7, 16, 1);
        gsap.set(star, { width: size, height: size });

        // Sway, turn and twinkle all the time (on the inner star)
        gsap.to(inner, {
          x: () => gsap.utils.random(-50, 50),
          duration: gsap.utils.random(2.2, 4),
          ease: 'sine.inOut',
          yoyo: true,
          repeat: -1,
        });
        gsap.to(inner, {
          rotation: gsap.utils.random([-360, 360]),
          duration: gsap.utils.random(6, 12),
          ease: 'none',
          repeat: -1,
        });
        gsap.to(inner, {
          opacity: gsap.utils.random(0.35, 0.6),
          scale: 0.8,
          duration: gsap.utils.random(0.6, 1.4),
          ease: 'sine.inOut',
          yoyo: true,
          repeat: -1,
          delay: gsap.utils.random(0, 2),
        });

        // Fall from top to bottom, then start again from a new place
        const fall = (firstTime) => {
          const height = window.innerHeight;
          gsap.set(star, {
            x: gsap.utils.random(0, window.innerWidth - size),
            y: firstTime ? gsap.utils.random(-height, -30) : -40,
            opacity: gsap.utils.random(0.65, 1),
          });
          gsap.to(star, {
            y: height + 40,
            duration: gsap.utils.random(8, 16),
            ease: 'none',
            delay: firstTime ? gsap.utils.random(0, 4) : gsap.utils.random(0, 2),
            onComplete: () => fall(false),
          });
        };
        fall(true);
      });

      // A shooting star flies across the top every few seconds
      const shooting = layer.querySelector('.xmas-shooting');
      const shoot = () => {
        const width = window.innerWidth;
        const fromLeft = Math.random() > 0.5;
        const startX = fromLeft ? gsap.utils.random(-40, width * 0.3) : gsap.utils.random(width * 0.7, width + 40);
        const startY = gsap.utils.random(40, window.innerHeight * 0.3);
        const travel = gsap.utils.random(width * 0.35, width * 0.6);
        gsap
          .timeline({ delay: gsap.utils.random(4, 9), onComplete: shoot })
          .set(shooting, {
            x: startX,
            y: startY,
            rotation: fromLeft ? 18 : 162,
            opacity: 0,
            scaleX: 0.3,
          })
          .to(shooting, { opacity: 1, scaleX: 1, duration: 0.25, ease: 'power1.out' })
          .to(shooting, {
            x: fromLeft ? startX + travel : startX - travel,
            y: startY + travel * 0.32,
            duration: 1.1,
            ease: 'power1.in',
          }, 0)
          .to(shooting, { opacity: 0, duration: 0.35, ease: 'power1.in' }, 0.8);
      };
      shoot();
    }, layer);

    return () => ctx.revert();
  }, []);

  if (!show) return null;

  return (
    <div className="xmas-stars" ref={layerRef} aria-hidden="true">
      {Array.from({ length: STAR_COUNT_DESKTOP }, (_, index) => (
        <span className="xmas-star" key={index}>
          <span className="xmas-star-inner">
            <Star />
          </span>
        </span>
      ))}
      <span className="xmas-shooting" />
    </div>
  );
}

export default ChristmasStars;
