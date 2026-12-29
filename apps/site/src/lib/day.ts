/** Minutes from nine to twelve. */
export const MORNING = 180;
/** How long the user takes when Crewlight shows the question at once. */
const PROMPT_ANSWER = 1;

/** Minutes each agent works before it asks, again and again. */
const WORK: Readonly<Record<string, readonly number[]>> = {
  "checkout-api": [14, 31, 22, 40, 18, 35, 27],
  "web-client": [27, 19, 44, 16, 33, 24, 38],
  "billing-worker": [38, 26, 17, 29, 41, 20, 30],
  "docs-site": [9, 47, 21, 36, 15, 32, 28],
  "search-index": [21, 24, 35, 13, 46, 19, 34],
};

export interface Wait {
  from: number;
  to: number;
}

export interface Morning {
  lanes: { id: string; waits: Wait[] }[];
  /** Minutes that the agents stood still, added up. */
  waited: number;
  answered: number;
}

/**
 * The same work for five agents. The user either looks at the terminals every
 * so many minutes, or answers a minute after the question appears.
 */
export function planMorning(lookEvery: number | "crewlight"): Morning {
  let waited = 0;
  let answered = 0;
  const lanes = Object.entries(WORK).map(([id, work]) => {
    let now = 0;
    const waits = work.map((minutes) => {
      const from = now + minutes;
      const to =
        lookEvery === "crewlight"
          ? from + PROMPT_ANSWER
          : Math.ceil(from / lookEvery) * lookEvery;
      now = to;
      waited += Math.max(0, Math.min(to, MORNING) - Math.min(from, MORNING));
      answered += Number(to <= MORNING);
      return { from, to };
    });
    return { id, waits };
  });
  return { lanes, waited, answered };
}
