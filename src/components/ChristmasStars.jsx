import { useEffect, useRef } from 'react';
import { gsap } from 'gsap';
import { isChristmasSeason } from '../utils/season.js';
import './ChristmasStars.css';

// Christmas decorations falling over the Home page (GSAP).
// - gold stars, snowflakes, little presents and Christmas trees fall from
//   the top of the screen to the bottom, swaying and turning as they go,
//   then start again from the top
// - now and then a shooting star flies across the top of the screen
//
// Only shown in the Christmas season (1st December to 6th January), so it
// switches itself off afterwards. Nothing can be clicked or covered by it,
// and visitors who ask for less motion don't see it at all.

// How many of each fall at once: on computers / on phones
const KINDS = [
  { kind: 'star', desktop: 14, phone: 6, size: [7, 16] },
  { kind: 'snow', desktop: 16, phone: 8, size: [8, 18] },
  { kind: 'gift', desktop: 5, phone: 2, size: [12, 18] },
  { kind: 'tree', desktop: 5, phone: 2, size: [14, 20] },
];

// One list of every falling piece; `phone` marks the ones kept on phones
const ITEMS = KINDS.flatMap(({ kind, desktop, phone, size }) =>
  Array.from({ length: desktop }, (_, index) => ({ kind, size, phone: index < phone })),
);


function Star() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 1.8l2.9 6.6 7.2.6-5.5 4.7 1.7 7-6.3-3.8-6.3 3.8 1.7-7L1.9 9l7.2-.6z" />
    </svg>
  );
}

function Snowflake() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g strokeWidth="1.8" strokeLinecap="round" fill="none">
        <path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7" />
        <path d="M9.5 3.8L12 6l2.5-2.2M9.5 20.2L12 18l2.5 2.2M4.4 10.2l3.1-1.1-.6-3.3M19.6 13.8l-3.1 1.1.6 3.3M4.4 13.8l3.1 1.1-.6 3.3M19.6 10.2l-3.1-1.1.6-3.3" />
      </g>
    </svg>
  );
}

function Gift() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="9" width="18" height="13" rx="1.5" className="xmas-gift-box" />
      <rect x="2" y="6.5" width="20" height="4.5" rx="1.2" className="xmas-gift-lid" />
      <rect x="10.6" y="6.5" width="2.8" height="15.5" className="xmas-gift-ribbon" />
      <path d="M12 6.5C9.5 2.5 5.5 3.6 7.2 6.5M12 6.5c2.5-4 6.5-2.9 4.8 0" className="xmas-gift-bow" />
    </svg>
  );
}

function Tree() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M12 3l5 7h-2.6l4.4 6H14.6l5.4 5H4l5.4-5H5.2l4.4-6H7z" className="xmas-tree-leaves" />
      <rect x="10.6" y="19.5" width="2.8" height="3.5" className="xmas-tree-trunk" />
      <path d="M12 0.6l.8 1.7 1.8.2-1.4 1.2.4 1.8-1.6-.9-1.6.9.4-1.8-1.4-1.2 1.8-.2z" className="xmas-tree-star" />
      <circle cx="10" cy="11.5" r="0.9" className="xmas-tree-ball" />
      <circle cx="14.2" cy="16" r="0.9" className="xmas-tree-ball" />
      <circle cx="9" cy="18" r="0.9" className="xmas-tree-ball is-gold" />
    </svg>
  );
}

const SHAPES = { star: Star, snow: Snowflake, gift: Gift, tree: Tree };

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
        const { kind, size: [smallest, biggest], phone: keepOnPhone } = ITEMS[index];

        // Fewer pieces on phones
        if (phone && !keepOnPhone) {
          star.style.display = 'none';
          return;
        }

        const inner = star.firstElementChild;
        const size = gsap.utils.random(smallest, biggest, 1);
        gsap.set(star, { width: size, height: size });

        // Sway from side to side all the time (on the inner piece)
        gsap.to(inner, {
          x: () => gsap.utils.random(-50, 50),
          duration: gsap.utils.random(2.2, 4),
          ease: 'sine.inOut',
          yoyo: true,
          repeat: -1,
        });

        if (kind === 'star' || kind === 'snow') {
          // Stars and snowflakes spin round and twinkle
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
        } else {
          // Presents and trees rock gently as they drop, staying upright
          gsap.fromTo(
            inner,
            { rotation: kind === 'gift' ? -30 : -14 },
            {
              rotation: kind === 'gift' ? 30 : 14,
              duration: gsap.utils.random(1.4, 2.4),
              ease: 'sine.inOut',
              yoyo: true,
              repeat: -1,
            },
          );
        }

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
      {ITEMS.map(({ kind }, index) => {
        const Shape = SHAPES[kind];
        return (
          <span className={`xmas-star is-${kind}`} key={index}>
            <span className="xmas-star-inner">
              <Shape />
            </span>
          </span>
        );
      })}
      <span className="xmas-shooting" />
    </div>
  );
}

export default ChristmasStars;
