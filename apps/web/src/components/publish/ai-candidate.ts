type CandidateState = {
  candidate?: { source: string; text: string };
  undo?: { previous: string; adopted: string };
};

type Action =
  | { type: "generated"; source: string; text: string }
  | { type: "discard" }
  | { type: "adopt"; current: string }
  | { type: "edited" | "undo" };

export function candidateReducer(
  state: CandidateState,
  action: Action,
): CandidateState {
  switch (action.type) {
    case "generated":
      return {
        ...state,
        candidate: { source: action.source, text: action.text },
      };
    case "discard":
      return { undo: state.undo };
    case "adopt":
      return state.candidate
        ? { undo: { previous: action.current, adopted: state.candidate.text } }
        : state;
    case "edited":
    case "undo":
      return { candidate: state.candidate };
  }
}
