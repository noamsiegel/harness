// The Instructions panel opens for a reviewer on an artifact until their first save there.
export const instructionsKey = (artifactId: string, email: string) =>
  `artifacts:instructions-seen:${artifactId}:${email.toLowerCase()}`;

// `seen` is the stored marker for this artifact and reviewer; `answered` counts their saved answers,
// so a reviewer who saved on another device is not onboarded again.
export const instructionsOpenOnLoad = (seen: string | null, answered: number) => seen === null && answered === 0;
