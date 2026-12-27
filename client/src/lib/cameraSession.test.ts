import { describe, it, expect, vi } from "vitest";
import { createCameraSession } from "./cameraSession";

function fakeStream() {
  const track = { stop: vi.fn(), readyState: "live" };
  track.stop.mockImplementation(() => {
    track.readyState = "ended";
  });
  return { track, getTracks: () => [track] };
}
type FakeStream = ReturnType<typeof fakeStream>;

function deferred() {
  let resolve!: (s: FakeStream) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<FakeStream>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const live = (...streams: FakeStream[]) => streams.filter((s) => s.track.readyState === "live");

/** A session whose getUserMedia calls are settled by hand, in any order. */
function manual() {
  const requests: ReturnType<typeof deferred>[] = [];
  const getUserMedia = vi.fn((_constraints: unknown) => {
    const d = deferred();
    requests.push(d);
    return d.promise;
  });
  return { session: createCameraSession({ getUserMedia }), requests, getUserMedia };
}

describe("createCameraSession", () => {
  it("passes the constraints through and returns the stream", async () => {
    const { session, requests, getUserMedia } = manual();
    const constraints = { video: true, audio: false };
    const started = session.start(constraints);
    const a = fakeStream();
    requests[0].resolve(a);
    expect(await started).toBe(a);
    expect(getUserMedia).toHaveBeenCalledWith(constraints);
    expect(session.holds(a)).toBe(true);
    expect(live(a)).toEqual([a]);
  });

  it("stops the held stream before asking for a new one", async () => {
    const { session, requests } = manual();
    const a = fakeStream();
    const first = session.start({});
    requests[0].resolve(a);
    await first;

    const second = session.start({});
    expect(a.track.stop).toHaveBeenCalledTimes(1);
    const b = fakeStream();
    requests[1].resolve(b);
    expect(await second).toBe(b);
    expect(live(a, b)).toEqual([b]);
    expect(session.holds(a)).toBe(false);
  });

  it("stops a stream that arrives after stop() and resolves null (closed during the permission prompt)", async () => {
    const { session, requests } = manual();
    const started = session.start({});
    session.stop();
    const a = fakeStream();
    requests[0].resolve(a);
    expect(await started).toBeNull();
    expect(a.track.stop).toHaveBeenCalledTimes(1);
    expect(session.holds(a)).toBe(false);
  });

  it.each([
    ["in order", [0, 1]],
    ["out of order", [1, 0]],
  ])("keeps only the latest of two overlapping starts (%s)", async (_label, order) => {
    const { session, requests } = manual();
    const streams = [fakeStream(), fakeStream()];
    const results = [session.start({}), session.start({})];
    for (const i of order) requests[i].resolve(streams[i]);
    expect(await results[0]).toBeNull();
    expect(await results[1]).toBe(streams[1]);
    expect(live(...streams)).toEqual([streams[1]]);
  });

  it("can stop() any number of times, and before any start", async () => {
    const { session, requests } = manual();
    session.stop();
    const a = fakeStream();
    const started = session.start({});
    requests[0].resolve(a);
    await started;
    session.stop();
    session.stop();
    expect(a.track.stop).toHaveBeenCalledTimes(1);
  });

  it("propagates a getUserMedia rejection and stays usable", async () => {
    const { session, requests } = manual();
    const denied = Object.assign(new Error("Permission denied"), { name: "NotAllowedError" });
    const started = session.start({});
    requests[0].reject(denied);
    await expect(started).rejects.toBe(denied);

    const a = fakeStream();
    const retry = session.start({});
    requests[1].resolve(a);
    expect(await retry).toBe(a);
  });

  it("propagates a synchronous getUserMedia throw as a rejection", async () => {
    const session = createCameraSession({
      getUserMedia: (_c: unknown): Promise<FakeStream> => {
        throw new TypeError("no mediaDevices");
      },
    });
    await expect(session.start({})).rejects.toThrow("no mediaDevices");
  });

  it("ignores the rejection of a start that was stopped or superseded", async () => {
    const { session, requests } = manual();
    const stopped = session.start({});
    session.stop();
    requests[0].reject(new Error("denied"));
    expect(await stopped).toBeNull();

    const superseded = session.start({});
    const latest = session.start({});
    const a = fakeStream();
    requests[2].resolve(a);
    requests[1].reject(new Error("in use"));
    expect(await superseded).toBeNull();
    expect(await latest).toBe(a);
    expect(live(a)).toEqual([a]);
  });
});
