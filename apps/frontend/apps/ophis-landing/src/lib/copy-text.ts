export async function copyText(button: HTMLButtonElement, value: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    button.textContent = 'Copied'
  } catch {
    button.textContent = 'Copy failed'
  }
  window.setTimeout(() => { button.textContent = 'Copy' },1400)
}
