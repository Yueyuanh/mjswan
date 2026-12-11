import { afterEach, describe, expect, it, vi } from 'vitest';
import { queueOrtRun } from '../../core/onnx/runQueue';
import { V038PilotController } from '../v038Orchestrator';

const mocks = vi.hoisted(() => ({ create: vi.fn(), fetchBytes: vi.fn() }));
vi.mock('../../core/onnx/ortEnv', () => ({ loadOrt: async () => ({ InferenceSession: { create: mocks.create } }) }));
vi.mock('../../loading_progress', () => ({ fetchWithProgress: mocks.fetchBytes }));

const config = {
  joint_names: ['joint'], limp_prone_joint_pos: [0], crawl_joint_pos: [0],
  ref_quat_biped: [1, 0, 0, 0], ref_quat_crawl: [1, 0, 0, 0],
  extended_models: { recovery: 'recovery', getup: 'getup', motion_biped: 'biped', motion_crawl: 'crawl', getup_getdown: 'power' },
};
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('V038 model loading lifetime', () => {
  it('releases a session that completes after disposal, and skips queued creations', async () => {
    let finish!: (session: unknown) => void;
    const release = vi.fn(async () => {});
    mocks.create.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    mocks.fetchBytes.mockResolvedValue(new ArrayBuffer(1));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(config))));
    const controller = await V038PilotController.create('/');
    await vi.waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    controller.dispose();
    finish({ release, inputNames: ['obs'], outputNames: ['act'] });
    await queueOrtRun(async () => {});
    await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('releases earlier sessions when a later model fails', async () => {
    const release = vi.fn(async () => {});
    mocks.fetchBytes.mockResolvedValue(new ArrayBuffer(1));
    mocks.create.mockResolvedValueOnce({ release }).mockRejectedValue(new Error('allocation failed'));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(config))));
    const controller = await V038PilotController.create('/');
    await vi.waitFor(() => expect(controller.snapshot().fsm.loadError).toContain('allocation failed'));
    await queueOrtRun(async () => {});
    expect(release).toHaveBeenCalledOnce();
    expect(controller.snapshot().fsm.ready).toBe(false);
    controller.dispose();
  });
});
