import { EventEmitter } from 'node:events';

import type { ConfigService } from '@nestjs/config';
import { chromium } from 'playwright-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PdfRendererService } from './pdf-renderer.service';

vi.mock('playwright-core', () => ({ chromium: { launch: vi.fn() } }));

function fakeBrowser() {
  const page = {
    setContent: vi.fn(),
    pdf: vi.fn().mockResolvedValue(Buffer.from('%PDF')),
  };
  const context = { newPage: vi.fn().mockResolvedValue(page), close: vi.fn() };
  return Object.assign(new EventEmitter(), {
    newContext: vi.fn().mockResolvedValue(context),
    close: vi.fn(),
  });
}

describe('PdfRendererService', () => {
  const launch = vi.mocked(chromium.launch);
  let service: PdfRendererService;

  beforeEach(() => {
    launch.mockReset();
    service = new PdfRendererService({ get: () => undefined } as unknown as ConfigService);
  });

  it('reuses one browser, and launches a new one after it dies', async () => {
    const first = fakeBrowser();
    const second = fakeBrowser();
    launch.mockResolvedValueOnce(first as never).mockResolvedValueOnce(second as never);

    await service.renderPdf('<p>1</p>');
    await service.renderPdf('<p>2</p>');
    expect(launch).toHaveBeenCalledTimes(1);

    first.emit('disconnected');
    await expect(service.renderPdf('<p>3</p>')).resolves.toEqual(Buffer.from('%PDF'));
    expect(launch).toHaveBeenCalledTimes(2);
    expect(second.newContext).toHaveBeenCalledTimes(1);
  });

  it('launches again after a failed launch', async () => {
    launch
      .mockRejectedValueOnce(new Error('no memory'))
      .mockResolvedValueOnce(fakeBrowser() as never);
    await expect(service.renderPdf('<p>1</p>')).rejects.toThrow('no memory');
    await expect(service.renderPdf('<p>2</p>')).resolves.toBeInstanceOf(Buffer);
  });
});
