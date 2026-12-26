import { useState } from "react";

/** Runs `reset` during render the moment `visible` turns true (no effect, so no extra cascading render). */
export const useResetOnOpen = (visible: boolean, reset: () => void): void => {
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) reset();
  }
};
