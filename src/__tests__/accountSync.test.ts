import { afterEach, expect, it, vi } from 'vitest';
import { connectOrCreateCloudGist, getGistArchiveFilename, pushArchiveToCloudGist } from '../engine/accountSync';
import { buildFullProfileArchive, buildOptimizationBundle, migrateArchiveToProfile } from '../engine/exportBundle';
import { loadQuestionBank } from '../data/loadBank';

const bundle = loadQuestionBank();
const profile = migrateArchiveToProfile({ displayName: 'Ada', nodeStates: {} }, bundle)!;
const archive = buildFullProfileArchive(profile, bundle, 'Ada');
const name = getGistArchiveFilename('Ada');
const listed = { id: 'a11', public: false, files: { [name]: { filename: name } } };
const network = vi.fn<typeof fetch>();

afterEach(() => {
  vi.unstubAllGlobals();
  network.mockReset();
});

it('ignores a public namesake and creates an unlisted Gist without credentials in the archive', async () => {
  vi.stubGlobal('fetch', network);
  network.mockResolvedValueOnce(Response.json([{ ...listed, public: true }]))
    .mockResolvedValueOnce(Response.json(listed));
  const result = await connectOrCreateCloudGist('example-bearer', 'Ada', archive);
  expect(result.createdNew).toBe(true);
  const init = network.mock.calls[1][1];
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body)).public).toBe(false);
  expect(String(init?.body)).not.toContain('example-bearer');
  const input = { ...profile, githubToken: 'example-bearer', apiKey: 'sample-key' };
  for (const data of [buildOptimizationBundle(input, bundle), buildFullProfileArchive(input, bundle)]) {
    expect(JSON.stringify(data)).not.toMatch(/example-bearer|sample-key/);
  }
});

it('discovers older Gists and reads a truncated archive without forwarding the bearer to raw storage', async () => {
  vi.stubGlobal('fetch', network);
  network.mockResolvedValueOnce(Response.json(Array(100).fill({ files: {}, public: false })))
    .mockResolvedValueOnce(Response.json([listed]))
    .mockResolvedValueOnce(Response.json({
      ...listed, files: { [name]: { truncated: true, raw_url: 'https://gist.githubusercontent.com/Ada/a11/raw/archive' } },
    }))
    .mockResolvedValueOnce(Response.json(archive));
  const result = await connectOrCreateCloudGist('test', 'Ada', archive);
  expect(result.remoteArchive?.displayName).toBe('Ada');
  expect(network.mock.calls[1][0]).toContain('page=2');
  expect(network.mock.calls[3][1]?.headers).toBeUndefined();
});

it('does not silently replace an unreadable remote or push to a now-public Gist', async () => {
  vi.stubGlobal('fetch', network);
  network.mockResolvedValueOnce(Response.json([listed]))
    .mockResolvedValueOnce(new Response('', { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...listed, public: true }));
  await expect(connectOrCreateCloudGist('test', 'Ada', archive)).rejects.toThrow('503');
  await expect(pushArchiveToCloudGist('test', listed.id, 'Ada', archive)).rejects.toThrow('已停止');
  expect(network.mock.calls.every(([, init]) => !init?.method)).toBe(true);
});
