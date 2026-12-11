// Location sheet: copied address and map links (shared/location.ts).
import { describe, expect, it } from "vitest";
import { addressForCopy, googleMapsHref, mapChoices } from "../shared/location";

describe("addressForCopy", () => {
  it("puts the venue's name first, not twice", () => {
    expect(addressForCopy("Stadthalle Musterdorf", "Hauptstraße, 12345 Musterdorf")).toBe("Stadthalle Musterdorf, Hauptstraße, 12345 Musterdorf");
    expect(addressForCopy("Stadthalle Musterdorf", "Stadthalle Musterdorf, Hauptstraße 1, 12345 Musterdorf")).toBe("Stadthalle Musterdorf, Hauptstraße 1, 12345 Musterdorf");
    expect(addressForCopy(null, " Hauptstraße 1, 12345 Musterdorf ")).toBe("Hauptstraße 1, 12345 Musterdorf");
  });
});

describe("googleMapsHref", () => {
  it("searches for name and address, without an address only a stored Google link", () => {
    expect(googleMapsHref({ name: "Stadthalle Musterdorf", address: "Hauptstraße, 12345 Musterdorf", mapUrl: null })).toBe(
      "https://www.google.com/maps/search/?api=1&query=Stadthalle%20Musterdorf%2C%20Hauptstra%C3%9Fe%2C%2012345%20Musterdorf",
    );
    expect(googleMapsHref({ name: "Halle", address: null, mapUrl: "https://maps.app.goo.gl/abc" })).toBe("https://maps.app.goo.gl/abc");
    expect(googleMapsHref({ name: "Halle", address: null, mapUrl: "https://www.google.com/maps/place/x" })).toBe("https://www.google.com/maps/place/x");
    expect(googleMapsHref({ name: "Halle", address: null, mapUrl: "https://www.openstreetmap.org/x" })).toBeNull();
    expect(googleMapsHref({ name: "Halle", address: null, mapUrl: null })).toBeNull();
  });
});

describe("mapChoices", () => {
  const place = { name: "Testhalle", address: "Am Sportplatz, 12345 Musterdorf", mapUrl: null };

  it("offers the device's own map first, then Google Maps", () => {
    expect(mapChoices(place, "apple").map((c) => c.href)).toEqual([
      "https://maps.apple.com/?q=Am%20Sportplatz%2C%2012345%20Musterdorf",
      "https://www.google.com/maps/search/?api=1&query=Testhalle%2C%20Am%20Sportplatz%2C%2012345%20Musterdorf",
    ]);
    expect(mapChoices(place, "android")[0]).toEqual({ kind: "geo", href: "geo:0,0?q=Am%20Sportplatz%2C%2012345%20Musterdorf" });
    expect(mapChoices(place, "other")[0]).toEqual({ kind: "osm", href: "https://www.openstreetmap.org/search?query=Am%20Sportplatz%2C%2012345%20Musterdorf" });
  });

  it("without an address only a stored map link, and only a web link", () => {
    expect(mapChoices({ name: "Halle", address: null, mapUrl: "https://maps.app.goo.gl/abc" }, "apple")).toEqual([{ kind: "google", href: "https://maps.app.goo.gl/abc" }]);
    expect(mapChoices({ name: "Halle", address: " ", mapUrl: "https://www.openstreetmap.org/x" }, "other")).toEqual([{ kind: "link", href: "https://www.openstreetmap.org/x" }]);
    expect(mapChoices({ name: "Halle", address: null, mapUrl: "javascript:alert(1)" }, "other")).toEqual([]);
    expect(mapChoices({ name: "Halle", address: null, mapUrl: null }, "android")).toEqual([]);
  });
});
