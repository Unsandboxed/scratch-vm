// An empty list is explicit membership; an absent list keeps legacy geometry-based behavior.
const copyFrameMembers = (frame, members) => {
    if (Array.isArray(members) && members.every(id => typeof id === 'string')) {
        frame.members = members.slice();
    }
};

module.exports = copyFrameMembers;
