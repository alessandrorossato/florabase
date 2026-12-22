import type { ReactNode } from "react";

import { ErrorState } from "../WorkspaceUI";
import type { AsyncState } from "./asyncState";
import { LoadingRegion } from "./Skeleton";
import { StaleNotice } from "./StaleNotice";
import { useFailingRefresh } from "./useFailingRefresh";

/**
 * Draws an `AsyncState`: the skeleton on first load, the value while it is known (also during and
 * after a failed refresh) and an error with Retry when there is nothing to keep.
 */
export function AsyncBoundary<T>({
  state,
  onRetry,
  loadingLabel,
  skeleton,
  errorMessage,
  children,
}: {
  state: AsyncState<T>;
  onRetry: () => void;
  loadingLabel: string;
  skeleton: ReactNode;
  errorMessage: ReactNode;
  children: (value: T) => ReactNode;
}) {
  const failing = useFailingRefresh(state);
  if (state.status === "loading")
    return <LoadingRegion label={loadingLabel}>{skeleton}</LoadingRegion>;
  if (state.status === "error")
    return <ErrorState onRetry={onRetry}>{errorMessage}</ErrorState>;
  return (
    <>
      {failing && (
        <StaleNotice onRetry={onRetry} pending={state.refresh === "pending"} />
      )}
      {children(state.value)}
    </>
  );
}
