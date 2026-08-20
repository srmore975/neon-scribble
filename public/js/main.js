import { Board } from './board.js';
import { Game } from './game.js';

const board = new Board(document.getElementById('board-canvas'));

const socket = io();
const game = new Game({ socket, board });

window.__game = game;