import { createDateStore } from "./localDate";

describe("createDateStore", () => {
  it("starts empty", () => {
    expect(createDateStore().get()).toBeNull();
  });

  it("returns what was set and notifies subscribers", () => {
    const store = createDateStore();
    const seen: (string | null)[] = [];
    store.subscribe(() => seen.push(store.get()));
    store.set("2030-01-02");
    expect(store.get()).toBe("2030-01-02");
    expect(seen).toEqual(["2030-01-02"]);
  });

  it("does not notify when the date is unchanged", () => {
    const store = createDateStore();
    store.set("2030-01-02");
    const listener = jest.fn();
    store.subscribe(listener);
    store.set("2030-01-02");
    expect(listener).not.toHaveBeenCalled();
  });

  it("stops notifying after unsubscribe", () => {
    const store = createDateStore();
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    unsubscribe();
    store.set("2030-01-03");
    expect(listener).not.toHaveBeenCalled();
  });

  it("clear() empties it and notifies", () => {
    const store = createDateStore();
    store.set("2030-01-02");
    const listener = jest.fn();
    store.subscribe(listener);
    store.clear();
    expect(store.get()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
