'use client';

import { createContext, useContext } from 'react';

/** Where the sidebar's Home tab leads. `/start` for a signed-out visitor to the hosted site, whose `/` is the landing page. */
const HomeHrefContext = createContext('/');

export const HomeHrefProvider = HomeHrefContext.Provider;
export const useHomeHref = () => useContext(HomeHrefContext);
