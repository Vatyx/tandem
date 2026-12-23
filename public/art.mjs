// Scene units, with each piece centered on its pickup area.
export const pieces = {
  star: '<path d="M-7-42Q0-56 7-42L19-21 42-18Q57-16 46-4L29 12 33 35Q35 47 22 41L0 30-22 41Q-35 47-33 35L-29 12-46-4Q-57-16-42-18L-19-21Z" fill="#ffcb47" stroke="none"/>',
  heart: '<path d="M0-25C-19-54-56-35-43-1Q-37 16-7 37Q0 42 7 37Q43 11 45-10C47-37 16-49 0-25Z" fill="#fa796c" stroke="none"/>',
  block: '<rect x="-42" y="-42" width="84" height="84" rx="8" fill="#5499ec" stroke="none"/>',
  ring: '<path d="M-48 0a48 48 0 1 1 96 0a48 48 0 1 1-96 0M-22 0a22 22 0 1 1 44 0a22 22 0 1 1-44 0" fill-rule="evenodd" fill="#23b6a1" stroke="none"/>',
}

const hats = [
  '',
  '<path d="M-15 0-20-20-8-12 0-25 8-12 20-20 15 0Z" fill="#ffba24"/>',
  '<circle cy="-23" r="5" fill="#f04f72"/><path d="M-16-5a16 16 0 0 1 32 0Z" fill="#f04f72"/><rect x="-19" y="-7" width="38" height="9" rx="4" fill="#ac254e"/>',
  '<path d="M-14-4-16-22Q-16-25-13-25H13Q16-25 16-22L14-4Z" fill="#30364e"/><rect x="-20" y="-5" width="40" height="6" rx="3" fill="#30364e"/>',
  '<path d="M-2 1V-10Q-20-7-21-25Q-3-26 0-13Q5-23 20-20Q18-6 2-9V1Z" fill="#109865"/>',
  '<path d="M-14 0 0-29 14 0Z" fill="#ee589f"/><circle cy="-29" r="5" fill="#ffc23d"/>',
]

export function hat(index) {
  return `<g stroke="none">${hats[index] || ''}</g>`
}

// The first point is the click hotspot.
const silhouette = 'M-19-23 26-1 8 5 20 25 8 32-4 12-19 25Z'
export function arrow(color, accessory = 0) {
  return `<g stroke="none">
    <path d="${silhouette}" fill="${color}"/>
    <g transform="translate(-14 -14) rotate(-27) scale(.94)">${hat(accessory)}</g>
  </g>`
}

// The gaps between the folded fingers and thumb are transparent.
export function fist(color, accessory = 0) {
  return `<g transform="translate(-9 -9) rotate(-10)" fill="${color}" stroke="none">
    <path d="M-19-11V-16a4.5 4.5 0 0 1 9 0V-11ZM-7-11V-19a4.5 4.5 0 0 1 9 0V-8Q0-11-7-11Z"/>
    <rect x="5" y="-20" width="9" height="20" rx="4.5"/>
    <rect x="17" y="-15" width="8" height="17" rx="4"/>
    <path d="M-25-1Q-25-8-18-8H-5a5 5 0 0 1 0 10H-13Q-15 2-15 5H-5Q1 5 3 0Q7 6 15 1Q20 7 25 4Q25 12 17 18V24H-16V18Q-25 11-25-1Z"/>
    <g transform="translate(-7 -20) rotate(-13) scale(.87)">${hat(accessory)}</g>
  </g>`
}
