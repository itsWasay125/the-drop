import './style.css';
import Lenis from 'lenis';
import { DropScene } from './scene.js';
import { SoundController } from './audio.js';

const canvas = document.getElementById('webgl');
const preloader = document.getElementById('preloader');
const loaderArc = document.getElementById('loader-arc');
const loaderPercent = document.getElementById('loader-percent');
const scrollThumb = document.getElementById('scroll-thumb');

const audioToggle = document.getElementById('audio-toggle');
const iconAudioOff = document.getElementById('icon-audio-off');
const iconAudioOn = document.getElementById('icon-audio-on');

const menuToggle = document.getElementById('menu-toggle');
const menuClose = document.getElementById('menu-close');
const menuOverlay = document.getElementById('menu-overlay');

const RING_CIRCUMFERENCE = 2 * Math.PI * 28; // 175.93

function setLoaderProgress(percent) {
  const clamped = Math.max(0, Math.min(100, percent));
  loaderPercent.textContent = `${clamped}%`;
  loaderArc.style.strokeDashoffset = `${RING_CIRCUMFERENCE * (1 - clamped / 100)}`;
}

// 1. Audio controller
const sound = new SoundController();
audioToggle.addEventListener('click', async () => {
  const isPlaying = await sound.toggle();
  audioToggle.setAttribute('aria-pressed', String(isPlaying));
  iconAudioOff.classList.toggle('hidden', isPlaying);
  iconAudioOn.classList.toggle('hidden', !isPlaying);
});

// 2. Three.js WebGL Scene
const dropScene = new DropScene(canvas, {
  onProgress: setLoaderProgress,
  onReady: () => {
    setLoaderProgress(100);
    window.setTimeout(() => {
      preloader.classList.add('is-done');
    }, 220);
  },
});

// Safety fallback so preloader never hangs if an optional asset stalls
window.setTimeout(() => {
  if (!preloader.classList.contains('is-done')) {
    preloader.classList.add('is-done');
  }
}, 8000);

// 3. Lenis Smooth Scroll
const lenis = new Lenis({
  duration: 1.25,
  easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
  smoothWheel: true,
  touchMultiplier: 1.4,
});

function updateScroll() {
  const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
  const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));

  dropScene.setScrollProgress(progress);
  sound.onScrollProgress(progress);

  // Update sleek vertical scroll indicator thumb
  if (scrollThumb) {
    scrollThumb.style.transform = `translateY(${progress * 96}px)`;
  }
}

lenis.on('scroll', updateScroll);
window.addEventListener('scroll', updateScroll, { passive: true });
updateScroll();

function raf(time) {
  lenis.raf(time);
  requestAnimationFrame(raf);
}
requestAnimationFrame(raf);

// 4. Section Reveal Observer
const revealEls = document.querySelectorAll('.reveal');
const observer = new IntersectionObserver(
  (entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
      }
    });
  },
  { threshold: 0.25 }
);
revealEls.forEach((el) => observer.observe(el));

// 5. Fullscreen Menu Overlay + Smooth Jump Links
function setMenuOpen(open) {
  menuOverlay.classList.toggle('is-open', open);
  menuOverlay.setAttribute('aria-hidden', String(!open));
  menuToggle.setAttribute('aria-expanded', String(open));
  if (open) {
    lenis.stop();
    menuClose.focus();
  } else {
    lenis.start();
  }
}

menuToggle.addEventListener('click', () => setMenuOpen(true));
menuClose.addEventListener('click', () => setMenuOpen(false));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menuOverlay.classList.contains('is-open')) {
    setMenuOpen(false);
  }
});

document.querySelectorAll('[data-scroll-target]').forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    const targetProgress = parseFloat(link.getAttribute('data-scroll-target')) || 0;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    if (menuOverlay.classList.contains('is-open')) {
      setMenuOpen(false);
    }
    lenis.scrollTo(targetProgress * maxScroll, { duration: 1.4 });
  });
});
