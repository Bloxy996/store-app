// Phones and tablets give a tab little memory, and a model that does not fit
// fails to load. There: one copy of each model, on the processor (the
// graphics chip needs files twice the size). Works in workers too.
const nav = typeof navigator === 'undefined' ? {} : navigator;
const isPhone = /Android|iPhone|iPad/i.test(nav.userAgent || '') || (nav.deviceMemory || 8) <= 4;

export { isPhone };
