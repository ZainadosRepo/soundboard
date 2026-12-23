// Names shown for the values the app stores.

export const COLORS = {
  purple: "Violet",
  pink: "Rose",
  red: "Rouge",
  orange: "Orange",
  yellow: "Jaune",
  green: "Vert",
  lightBlue: "Bleu clair",
  darkBlue: "Bleu foncé",
  black: "Noir",
};

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const noteName = (note) => `${NOTES[note % 12]}${Math.floor(note / 12) - 2}`;

export const percent = (gain) => `${Math.round(gain * 100)} %`;

export const classes = (...names) => names.filter(Boolean).join(" ");
