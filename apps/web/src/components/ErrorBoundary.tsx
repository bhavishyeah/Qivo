import { Component, type ReactNode } from "react";
import { captureError } from "../lib/monitoring";

type Props = { fallback: ReactNode; children: ReactNode };
type State = { failed: boolean };

/** Catches render and lazy-chunk load errors. The fallback offers its own reload. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error(error);
    captureError(error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
