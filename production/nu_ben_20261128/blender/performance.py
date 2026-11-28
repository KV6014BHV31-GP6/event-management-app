"""Bake a deterministic FK performance. Bones rotate about their native MPFB joint centres."""
import math
from mathutils import Matrix, Quaternion, Vector

V = Vector
I = Quaternion()
X, Y, Z = (V(v) for v in [(1,0,0),(0,1,0),(0,0,1)])
def rot(axis, degrees):
    return Quaternion(axis, math.radians(degrees))

def ease(frame, start, end):
    t = min(1.,max(0.,(frame-start)/(end-start)))
    return t*t*(3-2*t)

def curve(frame, marks):
    value = marks[0][1]
    for (a, old), (b, new) in zip(marks,marks[1:]):
        value += (new-old)*ease(frame,a,b)
    return value

def axes(forward, across):
    f = forward.normalized()
    n = f.cross(across).normalized()
    return Matrix((f,n.cross(f),n)).transposed().to_quaternion()

class Skeleton:
    def __init__(self, rig):
        self.rig = rig
        self.bones = rig.data.bones
        self.last = {}
        self.heads = {b.name:rig.matrix_world @ b.head_local for b in self.bones}
        self.tails = {b.name:rig.matrix_world @ b.tail_local for b in self.bones}

    def begin(self, frame):
        self.frame = frame
        self.deltas, self.positions = {}, {}

    def delta(self, name):
        if name in self.deltas:
            return self.deltas[name]
        parent = self.bones[name].parent
        return self.delta(parent.name) if parent else I

    def head(self, name):
        if name not in self.positions:
            parent = self.bones[name].parent
            if parent:
                pn = parent.name
                self.positions[name] = self.head(pn) + self.delta(pn) @ (self.heads[name]-self.heads[pn])
            else:
                self.positions[name] = self.heads[name]
        return self.positions[name]

    def orient(self, name, world):
        bone = self.bones[name]
        parent = self.delta(bone.parent.name) if bone.parent else I
        rest = bone.matrix_local.to_quaternion()
        local = rest.inverted() @ parent.inverted() @ world @ rest
        if name in self.last:
            local.make_compatible(self.last[name])
        self.last[name] = local.copy()
        pb = self.rig.pose.bones[name]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = local
        pb.keyframe_insert("rotation_quaternion",frame=self.frame,group=name)
        self.deltas[name] = world
        # Pose accesses are topological. No descendant is cached before its parent is oriented.

    def swing(self, name, rest_direction, direction):
        parent = self.delta(self.bones[name].parent.name)
        self.orient(name, (parent @ rest_direction).rotation_difference(direction) @ parent)

    def relative(self, name, rotation):
        self.orient(name, rotation @ self.delta(self.bones[name].parent.name))

    def arm(self, side, goal, pole):
        a,b,c = [key+"."+side for key in ["upperarm01","lowerarm01","wrist"]]
        v1, v2 = self.heads[b]-self.heads[a], self.heads[c]-self.heads[b]
        start = self.head(a)
        axis = (goal-start).normalized()
        reach = min((goal-start).length,v1.length+v2.length-.00001)
        along = (v1.length_squared-v2.length_squared+reach**2)/(2*reach)
        bend = (pole-axis*axis.dot(pole)).normalized()
        elbow = start+axis*along+bend*math.sqrt(max(0,v1.length_squared-along**2))
        self.swing(a,v1,elbow-start)
        self.swing(b,v2,goal-self.head(b))

    def digit(self, side, digit, target, normal, grip):
        names = [f"finger{digit}-{i}.{side}" for i in [1,2,3]]
        base = self.head(names[0])
        rest = [self.tails[n]-self.heads[n] for n in names]
        lengths = [v.length for v in rest]
        # Planar FABRIK initialized with a dorsal arch to bend the knuckles over the rim.
        direction = (target-base).normalized()
        bend = (normal-direction*normal.dot(direction)).normalized()
        points = [base,base+(target-base)*.40+bend*.019,base+(target-base)*.78+bend*.015,target.copy()]
        for _ in range(18):
            points[3] = target.copy()
            for i in (2,1,0):
                points[i] = points[i+1]+(points[i]-points[i+1]).normalized()*lengths[i]
            points[0] = base
            for i in (0,1,2):
                points[i+1] = points[i]+(points[i+1]-points[i]).normalized()*lengths[i]
        hand = self.delta("wrist."+side)
        for i,n in enumerate(names):
            straight = hand @ rest[i]
            desired = straight.lerp(points[i+1]-points[i],grip)
            self.swing(n,rest[i],desired.normalized())

def prop_frame(frame, side, desk):
    if side=="R":
        rest = V((-.112,-.321,desk+.003+.018+.0046))
        held = V((-.092,-.279,1.012))
        lift = curve(frame,[(0,0),(66,0),(110,.91),(127,1),(179,1),(196,.94),(212,.94),(262,0),(329,0)])
        tilt = curve(frame,[(0,0),(74,0),(118,73),(143,69),(192,69),(207,64),(219,62),(253,0),(329,0)])
        yaw = -8*lift
    else:
        rest = V((.130,-.350,desk+.003+.015+.0003))
        held = V((.140,-.285,.844))
        lift = curve(frame,[(0,0),(105,0),(141,1),(179,1),(201,.98),(222,.98),(262,.31),(278,0),(329,0)])
        tilt = curve(frame,[(0,0),(112,0),(145,32),(206,32),(226,30),(273,0),(329,0)])
        yaw = 7*lift
    # Rotate around the left/right axis after clearance, flatten before landing.
    return rest.lerp(held,lift), rot(Z,yaw) @ rot(X,tilt)

def fingerspace(sk, side):
    wrist = sk.heads["wrist."+side]
    middle = sk.heads["finger3-1."+side]
    across = sk.heads["finger2-1."+side]-sk.heads["finger5-1."+side]
    desired = X if side=="R" else -X
    return axes(desired,Y) @ axes(middle-wrist,across).inverted()

def act(sk, frame, phone, paper, desk):
    sk.begin(frame)
    lean = curve(frame,[(0,.15),(15,.26),(55,1),(84,.82),(130,.45),(192,.45),(250,.90),(280,.87),(329,0)])
    sk.relative("spine03",rot(X,3.8*lean))
    sk.relative("spine02",rot(X,2.2*lean) @ rot(Y,-1.4*lean))
    sk.relative("spine01",rot(Z,1.6*lean))
    for side,sign in [("R",-1),("L",1)]:
        # Seat the thighs forward and let the lower legs fall under the seat.
        a,b,c = [key+"."+side for key in ["upperleg01","lowerleg01","foot"]]
        sk.swing(a,sk.heads[b]-sk.heads[a],V((.07*sign,-1,.015)))
        sk.swing(b,sk.heads[c]-sk.heads[b],V((.03*sign,.06,-1)))
        sk.orient(c,I)
    head_down = curve(frame,[(0,6),(25,17),(75,17),(112,8),(145,12),(173,8),(211,9),(254,17),(285,16),(329,5)])
    glance = curve(frame,[(0,-2),(23,-7),(99,-6),(130,8),(148,5),(170,-5),(225,-6),(271,6),(329,0)])
    sk.relative("neck01",rot(X,head_down*.42))
    sk.relative("head",rot(Z,glance*.66) @ rot(X,head_down*.58))
    blink = max(0.,*(1-abs(frame-f)/3.3 for f in (20,121,204,291)))
    for side, sign, prop in [("R",-1,phone),("L",1,paper)]:
        eye = "eye."+side
        eye_target = prop_frame(frame,"R",desk)[0].lerp(prop_frame(frame,"L",desk)[0],
            curve(frame,[(0,.15),(24,0),(99,0),(131,1),(146,1),(166,0),(227,0),(271,.8),(308,.55)]))
        direction = (eye_target-sk.head(eye)).normalized()
        parent = sk.delta(sk.bones[eye].parent.name)
        # Share the excursion with the neck. Extreme desk angles should not roll the pupils out of view.
        forward = parent @ (sk.tails[eye]-sk.heads[eye]).normalized()
        turn = forward.rotation_difference(direction)
        sk.orient(eye,I.slerp(turn,min(1.,math.radians(18)/max(turn.angle,.0001))) @ parent)
        sk.relative("orbicularis03."+side,rot(X,3+blink*25))
        sk.relative("orbicularis04."+side,rot(X,-blink*8))
        sk.relative("oculi01."+side,rot(Y,sign*(1.6+lean*3)))
        sk.relative("oris07."+side,rot(Y,sign*(1+4*ease(frame,281,325))))
        pos,q = prop_frame(frame,side,desk)
        prop.rotation_mode = "QUATERNION"
        prop.location,prop.rotation_quaternion = pos,q
        prop.keyframe_insert("location",frame=frame)
        prop.keyframe_insert("rotation_quaternion",frame=frame)
        if side=="R":
            reach = curve(frame,[(0,0),(10,0),(43,1),(275,1),(311,0),(329,0)])
            grip = curve(frame,[(0,0),(38,0),(61,1),(266,1),(287,0),(329,0)])
            local = V((-.075,.001,.043))
            home = V((-.238,-.171,.790))
            arc = .038
        else:
            reach = curve(frame,[(0,0),(45,0),(89,1),(283,1),(318,0),(329,0)])
            grip = curve(frame,[(0,0),(81,0),(102,1),(280,1),(300,0),(329,0)])
            local = V((.157,.021,.039))
            home = V((.239,-.155,.788))
            arc = .031
        shoulder = curve(frame,[(0,0),(8 if side=="R" else 42,0),(34 if side=="R" else 73,1),(265,1),(322,0)])
        sk.relative("clavicle."+side,rot(Z,-sign*5*shoulder) @ rot(Y,-sign*2.4*lean))
        goal = home.lerp(pos+q@local,reach) + Z*arc*math.sin(math.pi*reach)
        if side=="L":
            goal += X*.040*math.sin(math.pi*reach)
        sk.arm(side,goal,V((sign*.70,.56,-.82)))
        palm = fingerspace(sk,side)
        relaxed = rot(Z,sign*38) @ palm
        wrist_pose = relaxed.slerp(q@palm,reach)
        forearm = "lowerarm02."+side
        wrist = "wrist."+side
        axis = (sk.head(wrist)-sk.head(forearm)).normalized()
        delta = sk.delta(forearm)
        relative = wrist_pose @ delta.inverted()
        projection = axis * Vector((relative.x,relative.y,relative.z)).dot(axis)
        twist = Quaternion((relative.w,*projection)).normalized()
        if twist.w < 0:
            twist.negate()
        sk.orient(forearm,I.slerp(twist,.70) @ delta)
        sk.orient(wrist,wrist_pose)
        for digit in range(1,6):
            knuckle = sk.head(f"finger{digit}-1.{side}")
            ky = (q.inverted() @ (knuckle-pos)).y
            if side=="R":
                pad = V(([-.0387,.0375,.0361,.0371,.0220][digit-1],
                         .059 if digit==1 else ky, .0055 if digit==5 else .0023))
                opened = pad + V((-.023 if digit==1 else .007,0,.029))
            else:
                pad = V((.0885 if digit==1 else .058, .076 if digit==1 else ky,
                         [-.0056,.0018,.0018,.0028,.0038][digit-1]))
                opened = pad + V((.033 if digit==1 else .012,0,.0 if digit==1 else .032))
            anchor = opened.lerp(pad,grip)
            relaxed_tip = sk.head(wrist)+wrist_pose @ (sk.tails[f"finger{digit}-3.{side}"]-sk.heads[wrist])
            goal_tip = relaxed_tip.lerp(pos+q@anchor,reach)
            if side=="L" and digit==1:
                goal_tip += X*.034*math.sin(math.pi*reach)
            arch = X if side=="L" and digit==1 else Z
            if side=="R" and digit==1:
                arch = Y-X*.28+Z*.18
            sk.digit(side,digit,goal_tip,q@arch,reach)
