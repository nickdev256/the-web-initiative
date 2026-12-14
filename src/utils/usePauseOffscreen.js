import { useEffect } from 'react';

// Pauses an element's looping CSS animations while it is scrolled out of
// view, so phones are not busy animating things nobody can see. It sets
// data-offscreen (see index.css) while the element is off screen; a data
// attribute, so React never overwrites it when it updates className.
export function usePauseOffscreen(ref) {
  useEffect(() => {
    const element = ref.current;
    if (!element || !('IntersectionObserver' in window)) return undefined;

    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) delete element.dataset.offscreen;
      else element.dataset.offscreen = '';
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, [ref]);
}

// True once the page has finished loading, for things that can wait
// (such as the second, third and fourth slideshow photos).
export function whenPageLoaded(callback) {
  if (document.readyState === 'complete') {
    callback();
    return () => {};
  }
  window.addEventListener('load', callback, { once: true });
  return () => window.removeEventListener('load', callback);
}
