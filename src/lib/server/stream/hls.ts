// Movies and series are direct play only, so nothing is transcoded for them any more.
// Live TV still shares the transcode limit through these two hooks.
export const useLiveTranscodeCount = (_count: () => number) => {};
export const activeTranscodes = () => 0;
