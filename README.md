# UNO No Mercy

A Bengali UNO No Mercy browser game with local bot play and invite-code online rooms.

## Run the game

Requires Node.js 18 or newer. From this directory:

```sh
npm start
```

Open `http://localhost:4173`. For an online match, both players must open the same server address. One player chooses **👥**, creates a room and shares the six-character code; the friend joins with that code. The server starts a four-seat game (two humans and two bots) and keeps each player's cards private. Rooms live in server memory, so restarting the server ends the rooms. Browser reconnect uses a private local token.

To let a friend on another network join, deploy this Node app at a publicly reachable HTTPS URL and share that same URL plus the room code. Static-only hosting is not sufficient for multiplayer; the Node server must remain running and support Server-Sent Events and POST requests.

## Tests

```sh
npm test
```
