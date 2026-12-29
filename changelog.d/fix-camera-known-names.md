### Fixed

- The cameras now show only when the hub is opened by an address or name from your home network. Before, a bad website open on a phone or computer at home could have pointed its own name at the hub and watched them. If you open the hub by a public-looking name of your own, add it to `HUB_HOSTS` in `.env` or the cameras will read offline. The hub's log names the address it refused, once every ten minutes at most.
