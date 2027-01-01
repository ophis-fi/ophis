import { Color, Media } from '@cowprotocol/ui'

import styled, { createGlobalStyle, css } from 'styled-components/macro'

export const ScrollBarStyle = css`
  --scrollbarWidth: 0.6rem;
  scroll-behavior: smooth;

  &::-webkit-scrollbar {
    width: var(--scrollbarWidth);
    height: var(--scrollbarWidth);
  }

  &::-webkit-scrollbar-thumb {
    background-color: ${Color.explorer_borderPrimary};
    border-radius: 2rem;
  }

  &::-webkit-scrollbar-track {
    background: ${Color.explorer_bg2};
  }
`

export const GlobalStyle = createGlobalStyle`
  @font-face {
    font-family: Geist;
    src: url('/fonts/geist-sans-variable.woff2') format('woff2');
    font-weight: 100 900;
    font-display: swap;
  }

  /* Keep the same WebKit viewport width when the mobile menu locks scrolling. */
  html:has(.mobile-menu) {
    overflow-y: scroll;
  }
  body:has(.mobile-menu) {
    --scrollbarWidth: 8px;
    height: 100dvh;
  }
  html {
    height: 100%;
    -webkit-tap-highlight-color: transparent;
  }
  html,
  body,
  #root {
    display: block;
    max-width: 100vw;
    margin: 0;
    padding: 0;
    position: relative;
  }

  // TODO: remove this once we have a proper way to set global CSS variables for all apps
  :root {
    --cow-color-alert-text: ${Color.explorer_buttonWarning};
  }

  .hover {
    cursor: pointer;
  }

  /* Cystoscape - BatchViewer styles */
  .target-popper {
    max-width: 50rem;
    padding: 1rem;
    margin: 0 0 1rem 0;
    text-align: left;
    font-size: 1.2rem;
    border-radius: 0.5rem;
    border: 1px solid ${Color.explorer_border};
    background: ${Color.explorer_bg};
    color: ${Color.explorer_textPrimary};
    line-height: 1.4rem;
    word-break: break-all;
  }
  .target-popper tr > td:first-child {
    font-weight: bold;
    text-transform: uppercase;
    width: 6.5rem;
  }
`

export const MainWrapper = styled.div`
  --pageMaxWidth: 140rem;
  --gutter: max(0px, (100vw - var(--pageMaxWidth)) / 2);
  box-sizing: border-box;
  padding-inline: var(--gutter);
  width: 100%;
  min-height: 100vh;
  height: auto;
  margin: 0 auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
  flex-grow: 1;

  ${Media.upToMedium()} {
    flex-flow: column wrap;
    max-width: 100%;
  }

  ${Media.upToExtraSmall()} {
    flex-grow: 1;
  }

  > header {
    position: relative;
    z-index: 5;
    > a {
      z-index: 6;
    }
    width: auto;
    margin-inline: calc(-1 * var(--gutter));
  }
`
