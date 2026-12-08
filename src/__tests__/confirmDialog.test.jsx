// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  ConfirmDialogProvider,
  useConfirm,
  confirmDialog,
  promptDialog,
} from '../components/ConfirmDialogProvider.jsx';

function Harness({ onReady }) {
  const api = useConfirm();
  onReady(api);
  return null;
}

describe('Phase 2: ConfirmDialogProvider & useConfirm', () => {
  let container;
  let root;
  let hookApi;

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <ConfirmDialogProvider>
          <Harness onReady={(api) => { hookApi = api; }} />
        </ConfirmDialogProvider>
      );
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    hookApi = null;
  });

  it('resolves confirm() to true on Confirm and false on Cancel', async () => {
    let resultPromise;
    await act(async () => {
      resultPromise = hookApi.confirm('Delete item?', { variant: 'danger', confirmLabel: 'Delete' });
    });

    const dialog = container.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Delete item?');

    const confirmBtn = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Delete');
    expect(confirmBtn.className).toContain('bg-red-600');

    await act(async () => {
      confirmBtn.click();
    });
    expect(await resultPromise).toBe(true);
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();

    let cancelPromise;
    await act(async () => {
      cancelPromise = hookApi.confirm('Proceed?');
    });
    const cancelBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Cancel');
    await act(async () => {
      cancelBtn.click();
    });
    expect(await cancelPromise).toBe(false);
  });

  it('cancels on Escape key and backdrop click', async () => {
    let escPromise;
    await act(async () => {
      escPromise = hookApi.confirm('Escape test');
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(await escPromise).toBe(false);

    let backdropPromise;
    await act(async () => {
      backdropPromise = hookApi.prompt('Backdrop test');
    });
    const backdrop = container.querySelector('[role="presentation"]');
    await act(async () => {
      backdrop.click();
    });
    expect(await backdropPromise).toBeNull();
  });

  it('validates prompt input and resolves entered value on submit', async () => {
    let promptPromise;
    await act(async () => {
      promptPromise = hookApi.prompt('Enter days:', '', {
        required: true,
        validate: (val) => (Number(val) > 0 ? true : 'Must be > 0'),
      });
    });

    const input = container.querySelector('input');
    const okBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'OK');

    // Empty submit triggers required error and keeps dialog open
    await act(async () => {
      okBtn.click();
    });
    expect(container.querySelector('[role="alert"]').textContent).toBe('This field is required.');
    expect(container.querySelector('[role="alertdialog"]')).not.toBeNull();

    // Invalid value triggers custom validation message
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '-5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      okBtn.click();
    });
    expect(container.querySelector('[role="alert"]').textContent).toBe('Must be > 0');

    // Valid value resolves promise
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '14');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      okBtn.click();
    });
    expect(await promptPromise).toBe('14');
  });

  it('queues overlapping confirm/prompt requests FIFO without overwriting', async () => {
    let p1;
    let p2;
    await act(async () => {
      p1 = hookApi.confirm('First dialog');
      p2 = hookApi.prompt('Second dialog', 'abc');
    });

    expect(container.querySelector('#confirm-dialog-message').textContent).toBe('First dialog');

    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Confirm');
    await act(async () => {
      confirmBtn.click();
    });
    expect(await p1).toBe(true);

    // Second dialog automatically appears next
    expect(container.querySelector('#confirm-dialog-message').textContent).toBe('Second dialog');
    const okBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'OK');
    await act(async () => {
      okBtn.click();
    });
    expect(await p2).toBe('abc');
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('supports imperative confirmDialog() and promptDialog() helpers', async () => {
    let impConfirm;
    await act(async () => {
      impConfirm = confirmDialog('Imperative confirm?');
    });
    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Confirm');
    await act(async () => {
      confirmBtn.click();
    });
    expect(await impConfirm).toBe(true);

    let impPrompt;
    await act(async () => {
      impPrompt = promptDialog('Imperative prompt?', '42');
    });
    const okBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'OK');
    await act(async () => {
      okBtn.click();
    });
    expect(await impPrompt).toBe('42');
  });
});
