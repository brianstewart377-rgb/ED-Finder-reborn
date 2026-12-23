Steps that only the owner can do, in a browser. `update.py` shows each at the end of
a look and of an update.

One step is one heading, "id: what it is". A line "Done when:" with a question for the
database keeps a step in view until the answer is yes. Without that line it is shown
until one update has come to its end.

## keep-my-plans: Keep your colony plans on your account
Done when: EXISTS (SELECT 1 FROM v3_private.colony_plan)
In the browser that has your main plans, open Build while signed in, and press
"Keep them on my account". Wait until it says "Kept on your account".
Then do the same in your other browsers.
