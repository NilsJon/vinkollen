import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function database() {
 const sqlite=new DatabaseSync(':memory:');
 for(const name of ['0001_cloud.sql','0002_review_text.sql','0003_placements.sql','0004_rating_sync.sql']) sqlite.exec(readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8'));
 const db={prepare(sql) {let args=[];const st=sqlite.prepare(sql);return {bind(...values){args=values;return this;},async first(){return st.get(...args)??null;},async all(){return {results:st.all(...args)};},async run(){return {meta:st.run(...args)};}};},async batch(statements){sqlite.exec('BEGIN');try {const results=[];for(const s of statements)results.push(await s.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 return {db,sqlite};
}
