import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './styles/index.css';
import { applyTheme, readThemeMode } from './features/theme/themeMode.js';

// Before first paint, so a light-theme user never sees a dark flash.
applyTheme(readThemeMode());

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
