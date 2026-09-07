# Analytics events

Replit Project Analytics injects the Umami tracker after analytics is enabled and the app is published. In development, and whenever the tracker is unavailable, these calls safely do nothing.

No event below contains personal information or free-form listing content.

## Virtual-tour engagement

| Description | Event name |
| --- | --- |
| A buyer opens a listing's virtual tour | `virtual_tour_opened` |
| A buyer selects a room directly from the room list | `virtual_tour_room_selected` |
| A buyer moves to a connected room through a panorama hotspot | `virtual_tour_hotspot_used` |

### Dimensions

| Event | Dimensions |
| --- | --- |
| `virtual_tour_opened` | `listing_id`, `entry_point` (`listing_badge` or `photo_gallery`) |
| `virtual_tour_room_selected` | `listing_id`, `room_id`, `room_position` |
| `virtual_tour_hotspot_used` | `listing_id`, `room_id`, `room_position` |

`room_id` is the destination room. `room_position` is its zero-based position in the tour's room collection and can support aggregate analysis without using seller-entered room names.

### Funnel analysis

- Compare listing-detail pageviews with `virtual_tour_opened` to measure tour-open rate.
- Compare `virtual_tour_opened` with either room-navigation event to measure active tour exploration.
- Group room-navigation events by `room_id`, `room_position`, and event name to see which destinations attract attention and whether buyers reach them directly or through hotspots.