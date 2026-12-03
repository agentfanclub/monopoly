import type { GameCard } from './types';

// Classic 16-card US Monopoly Chance deck.
const chanceCards: GameCard[] = [
  {
    id: 'ch-go',
    deck: 'chance',
    message: 'Advance to GO. Collect $200.',
    moveToTile: 0,
  },
  {
    id: 'ch-illinois',
    deck: 'chance',
    message: 'Advance to Illinois Avenue. If you pass GO, collect $200.',
    moveToTile: 24,
  },
  {
    id: 'ch-stcharles',
    deck: 'chance',
    message: 'Advance to St. Charles Place. If you pass GO, collect $200.',
    moveToTile: 11,
  },
  {
    id: 'ch-utility',
    deck: 'chance',
    message: 'Advance to nearest Utility. If owned, pay owner 10 times dice roll.',
    nearestType: 'company',
    rentMultiplier: 10,
  },
  {
    id: 'ch-railroad-1',
    deck: 'chance',
    message: 'Advance to the nearest Railroad. If owned, pay owner twice the rental.',
    nearestType: 'railroad',
    rentMultiplier: 2,
  },
  {
    id: 'ch-railroad-2',
    deck: 'chance',
    message: 'Advance to the nearest Railroad. If owned, pay owner twice the rental.',
    nearestType: 'railroad',
    rentMultiplier: 2,
  },
  {
    id: 'ch-dividend',
    deck: 'chance',
    message: 'Bank pays you dividend of $50.',
    reward: 50,
  },
  {
    id: 'ch-gooJF',
    deck: 'chance',
    message: 'Get Out of Jail Free. Keep this card until needed or traded.',
    getOutOfJailFree: true,
  },
  {
    id: 'ch-back3',
    deck: 'chance',
    message: 'Go back 3 spaces.',
    moveBy: -3,
  },
  {
    id: 'ch-jail',
    deck: 'chance',
    message: 'Go directly to Jail. Do not pass GO, do not collect $200.',
    goToJail: true,
  },
  {
    id: 'ch-repairs',
    deck: 'chance',
    message: 'Make general repairs on all your property: pay $25 per house and $100 per hotel.',
    repairsPerHouse: 25,
    repairsPerHotel: 100,
  },
  {
    id: 'ch-speeding',
    deck: 'chance',
    message: 'Speeding fine: pay $15.',
    penalty: 15,
  },
  {
    id: 'ch-reading',
    deck: 'chance',
    message: 'Take a trip to Reading Railroad. If you pass GO, collect $200.',
    moveToTile: 5,
  },
  {
    id: 'ch-boardwalk',
    deck: 'chance',
    message: 'Take a walk on the Boardwalk.',
    moveToTile: 39,
  },
  {
    id: 'ch-chairman',
    deck: 'chance',
    message: 'You have been elected Chairman of the Board. Pay each player $50.',
    payEachPlayer: 50,
  },
  {
    id: 'ch-loan',
    deck: 'chance',
    message: 'Your building loan matures. Collect $150.',
    reward: 150,
  },
];

export default chanceCards;
