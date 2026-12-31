// Fonts offered for text. The bundled ones live in fonts/, so they look the same on every computer and offline.
import { emit } from './state.js';

const SYSTEM = ['Segoe UI', 'Impact', 'Arial Black', 'Trebuchet MS', 'Georgia', 'Courier New', 'Comic Sans MS', 'Bahnschrift'];
const BUNDLED = {
  Pixel: [
    'Press Start 2P', 'Pixelify Sans', 'VT323', 'Jersey 10', 'Jersey 25', 'Handjet', 'Tiny5', 'Micro 5', 'Bitcount Single', 'Bitcount Grid Double', 'Jacquard 12',
  ],
  'Oyun ve başlık': [
    'Bangers', 'Luckiest Guy', 'Sigmar One', 'Baloo 2', 'Bungee', 'Bungee Shade', 'Black Ops One', 'Russo One', 'Audiowide', 'Chakra Petch', 'Exo 2', 'Kanit',
    'Anton', 'Bebas Neue', 'Rubik Glitch', 'Rubik Wet Paint', 'Nosifer',
  ],
  Sade: ['Montserrat', 'Poppins', 'Oswald'],
  'El yazısı': ['Lobster', 'Pacifico', 'Caveat Brush'],
};
export const FONT_GROUPS = [...Object.entries(BUNDLED), ['Windows', SYSTEM]];
const bundled = Object.values(BUNDLED).flat();
/** These come in one weight; making them bolder only smears them. */
export const isBundled = (font) => bundled.includes(font);

/** Resolves when every bundled font has loaded or failed. */
export const fontsReady = Promise.allSettled(bundled.map(async (name) => {
  const face = new FontFace(name, `url(fonts/${name.toLowerCase().replaceAll(' ', '')}.woff2)`);
  document.fonts.add(await face.load());
})).then((results) => {
  for (const r of results) if (r.reason) console.warn('font', r.reason);
  emit('fonts');
});
