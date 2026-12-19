export const VALID_CSV = `# ENTITIES
id,type,name,currency,icon,color,owner_id,order,row,position,include_in_total
__system_balance_adjustment__,account,"Balance Adjustments",EUR,refresh-cw,,,0,0,-1,true
e1,income,"Salary",EUR,briefcase,,,0,0,0,true
e2,account,"Bank Account",EUR,landmark,,,0,0,0,true
e3,category,"Groceries",EUR,shopping-cart,,,0,0,0,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor
p1,e1,all-time,2026-01,300000
p2,e3,all-time,2026-01,50000

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,300000,EUR,1706745600000,
t2,e2,e3,15000,EUR,1706832000000,"Weekly groceries"`;
