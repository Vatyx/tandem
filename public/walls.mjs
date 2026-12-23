// Shared by the editor and play mode. Coordinates match the collision edges.
function zone(w, h, color, symbol = '') {
  return `<rect width="${w}" height="${h}" fill="${color}" stroke="none"/>${symbol}`
}

export function wallArt(w, h) {
  return zone(w, h, '#77849a')
}

export function goalArt(w, h) {
  const scale = Math.min(w / 64, h / 64, 1)
  return zone(w, h, '#79dcab',
    `<path transform="translate(${w/2} ${h/2}) scale(${scale})" d="M-20 0-14-6-5 3 14-16 20-10-5 15Z" fill="#12634e" stroke="none"/>`)
}

export function hazardArt(w, h) {
  const scale = Math.min(w / 36, h / 36, 1)
  return zone(w, h, '#fa7073',
    `<path transform="translate(${w/2} ${h/2}) scale(${scale})" d="M-11-7-7-11 0-4 7-11 11-7 4 0 11 7 7 11 0 4-7 11-11 7-4 0Z" fill="#942b43" stroke="none"/>`)
}
