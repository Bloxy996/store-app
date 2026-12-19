import { Svg } from '../../components/icons.jsx';

// Monoline icons a game project can use, keyed by the id saved in
// `.store/workspace.json`. `general` and `drafts` are those spaces' own icons.
const PATHS = {
  gamepad: <><rect x="2.5" y="7" width="19" height="11" rx="5" /><line x1="7" y1="11" x2="7" y2="14" /><line x1="5.5" y1="12.5" x2="8.5" y2="12.5" /><circle cx="15.5" cy="11.5" r="0.6" /><circle cx="17.8" cy="13.6" r="0.6" /></>,
  sword: <><path d="M14.5 3H21v6.5L9.5 21" /><path d="M21 3L8 16" /><path d="M5 13l6 6" /><path d="M7.5 16.5L3 21" /></>,
  shield: <><path d="M12 3l8 3v6c0 4.6-3.3 8-8 9-4.7-1-8-4.4-8-9V6z" /></>,
  castle: <><path d="M4 21V8h3V5h2v3h2V5h2v3h2V5h2v3h3v13z" /><path d="M10 21v-4a2 2 0 0 1 4 0v4" /></>,
  map: <><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" /><line x1="9" y1="4" x2="9" y2="18" /><line x1="15" y1="6" x2="15" y2="20" /></>,
  rocket: <><path d="M12 3c3.5 2.5 5 6 5 9.5L14.5 16h-5L7 12.5C7 9 8.5 5.5 12 3z" /><circle cx="12" cy="10" r="1.7" /><path d="M9.5 16L8 21l4-2 4 2-1.5-5" /></>,
  planet: <><circle cx="12" cy="12" r="5.5" /><path d="M5.2 15.3C3.3 16.6 2.3 17.8 2.7 18.5c.8 1.3 5.6-.5 10.8-3.8s8.7-7 7.9-8.3c-.4-.7-1.9-.5-4 .3" /></>,
  robot: <><rect x="4.5" y="8" width="15" height="11" rx="2.5" /><line x1="12" y1="8" x2="12" y2="4.5" /><circle cx="12" cy="3.7" r="0.9" /><circle cx="9" cy="13" r="1.2" /><circle cx="15" cy="13" r="1.2" /><line x1="9.5" y1="16.5" x2="14.5" y2="16.5" /></>,
  puzzle: <><path d="M9 4h4v2.5a1.8 1.8 0 1 0 3.5 0V4H20v6h-2.2a1.8 1.8 0 1 0 0 3.5H20V20h-6v-2.2a1.8 1.8 0 1 0-3.5 0V20H4v-6h2.5a1.8 1.8 0 1 0 0-3.5H4V4z" /></>,
  dice: <><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="8.5" cy="8.5" r="0.7" /><circle cx="15.5" cy="8.5" r="0.7" /><circle cx="12" cy="12" r="0.7" /><circle cx="8.5" cy="15.5" r="0.7" /><circle cx="15.5" cy="15.5" r="0.7" /></>,
  cards: <><rect x="4" y="5" width="10" height="15" rx="2" transform="rotate(-8 9 12.5)" /><rect x="10.5" y="4" width="10" height="15" rx="2" transform="rotate(8 15.5 11.5)" /></>,
  flag: <><line x1="5" y1="21" x2="5" y2="3.5" /><path d="M5 4.5c4.5-2 6 2 10.5 0 1.5-.7 2.5-.7 3.5-.5v9c-1-.2-2-.2-3.5.5-4.5 2-6-2-10.5 0" /></>,
  car: <><path d="M4 16V12.5l2-5.5h12l2 5.5V16" /><path d="M3 12.5h18" /><rect x="3" y="12.5" width="18" height="5" rx="1.5" /><circle cx="7.5" cy="18" r="1.5" /><circle cx="16.5" cy="18" r="1.5" /></>,
  ball: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5l4.3 3.1-1.6 5h-5.4l-1.6-5z" /><path d="M12 3v4.5M20.5 9.5l-4.2 1.1M17.5 19l-2.8-3.4M6.5 19l2.8-3.4M3.5 9.5l4.2 1.1" /></>,
  tree: <><path d="M12 3l5 6.5h-2.5L18 14h-4.5v2h-3v-2H6l3.5-4.5H7z" /><line x1="12" y1="16" x2="12" y2="21" /></>,
  mountain: <><path d="M2.5 19.5L9 7l4 7 2.5-3.5 6 9z" /><path d="M7.2 10.5l1.8 1.7 1.7-1.9" /></>,
  city: <><path d="M3 21V9l5-3v15" /><path d="M8 21V4h8v17" /><path d="M16 21V11h5v10" /><line x1="2" y1="21" x2="22" y2="21" /><line x1="11" y1="8" x2="13" y2="8" /><line x1="11" y1="12" x2="13" y2="12" /><line x1="11" y1="16" x2="13" y2="16" /></>,
  ghost: <><path d="M5 21V10.5a7 7 0 0 1 14 0V21l-2.3-2-2.4 2-2.3-2-2.3 2-2.4-2z" /><circle cx="9.5" cy="10.5" r="1" /><circle cx="14.5" cy="10.5" r="1" /></>,
  skull: <><path d="M12 3a8 8 0 0 0-5 14.2V20h10v-2.8A8 8 0 0 0 12 3z" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><line x1="10.5" y1="20" x2="10.5" y2="17.5" /><line x1="13.5" y1="20" x2="13.5" y2="17.5" /></>,
  orb: <><circle cx="12" cy="10.5" r="7" /><path d="M7 19.5h10l1.5 2h-13z" /><path d="M8.5 9a3.8 3.8 0 0 1 3-2.8" /></>,
  flask: <><path d="M9.5 3h5" /><path d="M10.5 3v6L5 18.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L13.5 9V3" /><line x1="7.7" y1="15" x2="16.3" y2="15" /></>,
  gem: <><path d="M6.5 4h11L21 9.5 12 20.5 3 9.5z" /><path d="M3 9.5h18M9 4l-1.5 5.5L12 20.5l4.5-11L15 4" /></>,
  crown: <><path d="M3.5 18.5L2.5 7.5l5 4L12 5l4.5 6.5 5-4-1 11z" /><line x1="3.5" y1="21" x2="20.5" y2="21" /></>,
  music: <><path d="M9 18V5.5l11-2.5v12.5" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="15.5" r="2.5" /></>,
  paw: <><ellipse cx="12" cy="16" rx="4" ry="3.3" /><circle cx="6" cy="11" r="1.6" /><circle cx="9.7" cy="7" r="1.6" /><circle cx="14.3" cy="7" r="1.6" /><circle cx="18" cy="11" r="1.6" /></>,
  sprout: <><path d="M12 21v-9" /><path d="M12 13c0-4-2.5-6-7-6 0 4 2.5 6 7 6z" /><path d="M12 11c0-3.5 2.3-5.5 7-6 0 4-2.5 6.5-7 6z" /></>,
  heart: <><path d="M12 20.5C5.5 16 3 12.5 3 9a4.5 4.5 0 0 1 9-1.5A4.5 4.5 0 0 1 21 9c0 3.5-2.5 7-9 11.5z" /></>,
  bolt: <><path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12z" /></>,
  drafts: <><path d="M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z" strokeDasharray="2.6 2.2" /><line x1="9" y1="12" x2="15" y2="12" /><line x1="9" y1="16" x2="13" y2="16" /></>,
  general: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /><line x1="8.5" y1="7.5" x2="15.5" y2="7.5" /><line x1="8.5" y1="11" x2="13.5" y2="11" /></>
};

const PROJECT_ICONS = Object.keys(PATHS).filter((k) => k !== 'general' && k !== 'drafts');
const DEFAULT_PROJECT_ICON = PROJECT_ICONS[0];

function ProjectIcon({ icon, size = 18 }) {
  return <Svg size={size}>{PATHS[icon] || PATHS[DEFAULT_PROJECT_ICON]}</Svg>;
}

export { ProjectIcon, PROJECT_ICONS, DEFAULT_PROJECT_ICON };
