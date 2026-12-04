import { afterEach, describe, expect, it, vi } from 'vitest';

import { AIClientError, createChatCompletion, createImageGeneration } from './openaiClient';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createImageGeneration', () => {
  it('requests base64 image output and returns a data url', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: [{ b64_json: 'abc123' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await createImageGeneration({
      baseUrl: 'https://api.example.test/v1',
      apiKey: 'sk-test',
      model: 'gpt-image-2',
      prompt: '生成一张总结图',
      size: '1024x1024',
    });

    expect(result).toEqual({
      dataUrl: 'data:image/png;base64,abc123',
      imageMarkdown: '![AI 生成图片](data:image/png;base64,abc123)',
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.test/v1/images/generations',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          model: 'gpt-image-2',
          prompt: '生成一张总结图',
          n: 1,
          size: '1024x1024',
        }),
      })
    );
  });
});

describe('createChatCompletion stream handling', () => {
  it('does not retry as non-streaming on 401 or 429 errors', async () => {
    for (const status of [401, 429]) {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: `HTTP ${status}` } }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      const onFallback = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      await expect(
        createChatCompletion(
          {
            baseUrl: 'https://api.example.test/v1',
            apiKey: 'sk-test',
            model: 'gpt-4o',
            messages: [{ role: 'user', content: 'hi' }],
            stream: true,
          },
          { onFallback }
        )
      ).rejects.toBeInstanceOf(AIClientError);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(onFallback).not.toHaveBeenCalled();
    }
  });

  it('parses CRLF-delimited SSE streams and trailing buffers without final blank line', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"世界"}}]}'));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const deltas: string[] = [];
    const result = await createChatCompletion(
      {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'sk-test',
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      },
      { onDelta: (d) => deltas.push(d) }
    );

    expect(result).toEqual({
      content: '你好世界',
      usedStream: true,
      usedFallback: false,
    });
    expect(deltas).toEqual(['你好', '世界']);
  });

  it('handles CRLF delimiter sequences split across chunk boundaries and avoids fallback on network failure', async () => {
    const encoder = new TextEncoder();
    const deltas: string[] = [];
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"a"}}]}\r\n\r'));
        controller.enqueue(encoder.encode('\ndata: {"choices":[{"delta":{"content":"b"}}]}\r\n\r\n'));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      )
    );

    const res = await createChatCompletion(
      {
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'sk-test',
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      },
      { onDelta: (d) => deltas.push(d) }
    );
    expect(res.content).toBe('ab');
    expect(deltas).toEqual(['a', 'b']);

    const offlineFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const onFallback = vi.fn();
    vi.stubGlobal('fetch', offlineFetch);

    await expect(
      createChatCompletion(
        {
          baseUrl: 'https://api.example.test/v1',
          apiKey: 'sk-test',
          model: 'gpt-4o',
          messages: [{ role: 'user', content: 'hi' }],
          stream: true,
        },
        { onFallback }
      )
    ).rejects.toMatchObject({ name: 'AIClientError', type: 'network' });

    expect(offlineFetch).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });
});
