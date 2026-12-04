// The public landing page (Firebase Hosting) only explains how to install the local
// helper; everything that touches the arms runs on the user's own machine.
const HOSTED_SUFFIXES = [".web.app", ".firebaseapp.com", ".hf.space"];

export const isHostedSpace = (): boolean =>
  typeof window !== "undefined" &&
  HOSTED_SUFFIXES.some((suffix) => window.location.hostname.endsWith(suffix));
