// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../components/Toast";
import { BACK_ONLINE_MESSAGE, OFFLINE_QUEUED_MESSAGE, useOnlineStatus } from "./useOnlineStatus";

function Probe({ onReconnect }: { onReconnect?: () => void }) {
  const online = useOnlineStatus(onReconnect);
  return <p data-testid="state">{online ? "online" : "offline"}</p>;
}

function setup(onReconnect?: () => void) {
  render(
    <ToastProvider>
      <Probe onReconnect={onReconnect} />
    </ToastProvider>,
  );
}

afterEach(cleanup);

describe("useOnlineStatus", () => {
  it("shows the offline toast when the browser goes offline", () => {
    setup();
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByTestId("state").textContent).toBe("offline");
    expect(screen.getByRole("status").textContent).toContain(OFFLINE_QUEUED_MESSAGE);
  });

  it("shows the back online toast and runs the reconnect callback", () => {
    const onReconnect = vi.fn();
    setup(onReconnect);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(screen.getByTestId("state").textContent).toBe("online");
    expect(screen.getByRole("status").textContent).toContain(BACK_ONLINE_MESSAGE);
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });
});
