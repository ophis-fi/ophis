import styled from 'styled-components/macro'

export const Panel = styled.aside`
  display: flex;
  flex-direction: column;
  padding: 8px;
  border-radius: 20px;
  background: ${({ theme }) => theme.paper};
  box-shadow: 0 14px 40px -20px rgba(23, 25, 28, 0.18);
  h2 {
    font-size: 14px;
    margin: 8px;
  }
  section {
    background: ${({ theme }) => theme.paper};
    border: 1px solid ${({ theme }) => theme.border};
    border-radius: 12px;
    padding: 12px;
  }
  ul {
    list-style: none;
    padding: 4px 12px;
    margin: 0;
    flex: 1 1 150px;
    height: 0;
    max-height: 270px;
    overflow-y: auto;
    background: ${({ theme }) => theme.paper};
    border: 1px solid ${({ theme }) => theme.border};
    border-radius: 12px;
  }
  li {
    padding: 8px 0;
  }
  li + li {
    border-top: 1px solid ${({ theme }) => theme.border};
  }
  section + h2,
  ul + h2 {
    margin-top: 20px;
  }
  section:first-of-type {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    gap: 8px;
    min-height: 128px;
    align-items: center;
  }
  section:first-of-type > svg {
    transform: rotate(-90deg);
  }
  section:first-of-type p {
    flex-direction: column;
    justify-content: center;
  }
  section:first-of-type small {
    margin: 0;
  }
  section:last-child {
    flex: 1;
  }
  p {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    min-height: 32px;
  }
  p small {
    margin-left: auto;
    color: ${({ theme }) => theme.text4};
  }
  section > svg {
    margin-left: 4px;
    color: ${({ theme }) => theme.text4};
  }
`
