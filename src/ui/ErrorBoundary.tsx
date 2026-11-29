import { Component, type ReactNode } from 'react';

/** Catches render errors in a subtree and shows a fallback instead of a blank screen. */
export default class ErrorBoundary extends Component<{ fallback: ReactNode | ((err: Error) => ReactNode); children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  componentDidCatch(err: Error) { console.error('[KVK] caught', err); }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    const f = this.props.fallback;
    return typeof f === 'function' ? f(err) : f;
  }
}
