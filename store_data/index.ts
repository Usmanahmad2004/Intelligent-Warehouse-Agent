// storer/index.ts

//Everday @ 8 AM - 24 hrs Window

import {runStorerTick} from './storer'
import {storerConfig} from './storer.config'

let running = false // no overlap

async function tick(){
    if(running) return;

    running = true;




}
