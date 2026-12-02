import {
  Link,
  useNavigate,
  type LinkComponentProps,
  type NavigateOptions,
} from '@tanstack/react-router';
import type { ReactElement } from 'react';
import type { RemoteRouter } from './router';

// TanStack Router types its links and its navigation against the one router a program registers,
// and that is the router of the full view. The Remote has a router of its own, so its links and
// its navigation are typed against that router here, once; the behaviour is the library's own.

/** `Link`, typed against the routes of the Remote. */
export type RemoteLinkComponent = <const TTo extends string | undefined = undefined>(
  props: LinkComponentProps<'a', RemoteRouter, string, TTo>,
) => ReactElement;

/** A link to an address of the Remote. */
export const RemoteLink = Link as unknown as RemoteLinkComponent;

/** `navigate`, typed against the routes of the Remote. */
export type RemoteNavigate = <const TTo extends string | undefined = undefined>(
  options: NavigateOptions<RemoteRouter, string, TTo>,
) => Promise<void>;

/** Navigates to an address of the Remote. */
export function useRemoteNavigate(): RemoteNavigate {
  return useNavigate() as unknown as RemoteNavigate;
}
