import { describe, expect, it } from "vitest"

import { hotspotPlacement } from "./VirtualTourViewer"

describe("virtual tour hotspot placement", () => {
  it("keeps placement aligned after horizontal panning, including across 360 degrees", () => {
    expect(hotspotPlacement({ yaw: 20, pitch: 0 }, 10, 0)).toEqual({
      visible: true,
      left: "60%",
      top: "50%",
    })
    expect(hotspotPlacement({ yaw: -175, pitch: 0 }, 175, 0)).toEqual({
      visible: true,
      left: "60%",
      top: "50%",
    })
  })

  it("keeps placement aligned after vertical panning", () => {
    expect(hotspotPlacement({ yaw: 0, pitch: 18 }, 0, 9)).toEqual({
      visible: true,
      left: "50%",
      top: "40%",
    })
    expect(hotspotPlacement({ yaw: 0, pitch: -18 }, 0, -9)).toEqual({
      visible: true,
      left: "50%",
      top: "60%",
    })
  })

  it("hides hotspots outside the current horizontal or vertical field of view", () => {
    expect(hotspotPlacement({ yaw: 56, pitch: 0 }, 0, 0).visible).toBe(false)
    expect(hotspotPlacement({ yaw: 0, pitch: 51 }, 0, 0).visible).toBe(false)
  })
})