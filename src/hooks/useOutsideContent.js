import { useCallback, useEffect, useRef } from 'react';

// For an editor that keeps its own state and sends text up through onChange:
// content that is not the text it sent last was written from outside (Chat's
// commands, lib/fileEdits.js) and is handed to `onOutside` to be read again.
// Returns `sent(text)`, to call with each text sent up.
function useOutsideContent(content, loading, onOutside) {
  const last = useRef(content);
  const sent = useCallback((text) => {
    last.current = text;
  }, []);
  const handler = useRef(onOutside);
  handler.current = onOutside;
  useEffect(() => {
    if (loading || last.current === content) return;
    last.current = content;
    handler.current(content);
  }, [content, loading]);
  return sent;
}

export { useOutsideContent };
